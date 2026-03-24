import { exec } from 'child_process';
import { promisify } from 'util';
import logger from '../utils/logger.js';

const execAsync = promisify(exec);

function wrapJS(code) {
  return '(() => { ' + code.replace(/\n/g, ' ') + ' })()';
}

async function runAgentBrowser(args, stdinInput = null, options = {}) {
  const cmd = `AGENT_BROWSER_HEADED=1 agent-browser ${args.join(' ')}`;
  logger.debug(`Running: ${cmd}${stdinInput ? ' (with stdin)' : ''}`);

  try {
    let result;
    if (stdinInput) {
      const { spawn } = await import('child_process');
      return new Promise((resolve, reject) => {
        const child = spawn('agent-browser', args, {
          env: { ...process.env, AGENT_BROWSER_HEADED: '1' },
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (data) => { stdout += data; });
        child.stderr.on('data', (data) => { stderr += data; });
        child.stdin.write(stdinInput);
        child.stdin.end();
        child.on('close', (code) => {
          if (stderr && !stderr.includes('DEBUG')) {
            logger.warn(`agent-browser stderr: ${stderr}`);
          }
          if (code !== 0) {
            reject(new Error(`Command failed: ${cmd}`));
          } else {
            resolve(stdout);
          }
        });
        child.on('error', reject);
      });
    } else {
      const { stdout, stderr } = await execAsync(cmd, { timeout: 60000 });
      if (stderr && !stderr.includes('DEBUG')) {
        logger.warn(`agent-browser stderr: ${stderr}`);
      }
      return stdout;
    }
  } catch (error) {
    logger.error(`agent-browser error: ${error.message}`);
    throw error;
  }
}

const reactFill = {
  name: 'react_fill',
  description: '使用 agent-browser 填写 React 表单字段，触发合成事件确保数据落库',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      selector: {
        type: 'string',
        description: 'CSS 选择器或 @ref (如 #id, @e1)'
      },
      value: {
        type: 'string',
        description: '要填写的值'
      }
    },
    required: ['selector', 'value']
  },

  handler: async (params) => {
    const { selector, ref, value } = params;
    const target = selector || (ref ? '@' + ref : null);

    logger.debug('React Fill: Filling with event simulation', { target, value });

    if (!target) throw new Error('selector or ref is required');
    if (!value && value !== '') throw new Error('value is required');

    let cssSelector = target;
    if (target.startsWith('@')) {
      const snapshotResult = await runAgentBrowser(['snapshot', '-i']);
      const refNum = target.substring(1);
      const refMatch = snapshotResult.match(new RegExp(`([a-z]+)\\s+\\[.*ref=${refNum}[^\\]]*\\]`));
      if (refMatch) {
        cssSelector = refMatch[1];
      }
      if (cssSelector === target) throw new Error(`Cannot resolve ref ${ref} to CSS selector`);
    }

    const escapedValue = value.replace(/'/g, "\\'").replace(/\\/g, '\\\\');
    const jsCode = `
(() => {
const selector = '${cssSelector}';
const value = '${escapedValue}';
const el = document.querySelector(selector);
if (!el) return { success: false, error: 'Element not found: ' + selector };

const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set
  || Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
  || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
if (!setter) return { success: false, error: 'Cannot get value setter' };

el.focus();
setter.call(el, value);
el.dispatchEvent(new Event('beforeinput', { bubbles: true, cancelable: true, composed: true }));
el.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: value }));
el.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
el.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true, composed: true }));
el.blur();
return { success: true, action: 'filled', selector, value, elementValue: el.value };
})();
`.replace(/\n/g, ' ');

    const result = await runAgentBrowser(['eval', '--stdin'], wrapJS(jsCode));
    return { success: true, action: 'react_fill_success', target, value, result };
  }
};

const reactClear = {
  name: 'react_clear',
  description: '使用 agent-browser 清除 React 表单字段，触发合成事件',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      selector: {
        type: 'string',
        description: 'CSS 选择器或 @ref'
      },
      ref: {
        type: 'string',
        description: '元素 ref (如 e20)'
      }
    },
    required: []
  },

  handler: async (params) => {
    const { selector, ref } = params;
    const target = selector || (ref ? '@' + ref : null);

    logger.debug('React Clear: Clearing with event simulation', { target });

    if (!target) throw new Error('selector or ref is required');

    let cssSelector = target;
    if (target.startsWith('@')) {
      const snapshotResult = await runAgentBrowser(['snapshot', '-i']);
      const refNum = target.substring(1);
      const refMatch = snapshotResult.match(new RegExp(`([a-z]+)\\s+\\[.*ref=${refNum}[^\\]]*\\]`));
      if (refMatch) {
        cssSelector = refMatch[1];
      }
      if (cssSelector === target) throw new Error(`Cannot resolve ref ${ref} to CSS selector`);
    }

    const jsCode = `
const selector = '${cssSelector}';
const element = document.querySelector(selector);
if (!element) return { success: false, error: 'Element not found: ' + selector };

const tagName = element.tagName.toLowerCase();
const type = (element.getAttribute('type') || element.type || '').toLowerCase();

if (element.disabled || element.readOnly) return { success: false, skipped: true, reason: 'disabled-or-readonly', selector };

element.focus();

if (tagName === 'select') {
  const hasEmptyOption = Array.from(element.options || []).some(opt => opt.value === '');
  if (element.multiple) {
    Array.from(element.options || []).forEach(opt => { opt.selected = false; });
  } else if (hasEmptyOption) {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')?.set;
    if (setter) setter.call(element, '');
  } else if (element.options && element.options.length > 0) {
    element.selectedIndex = 0;
  }
  element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
  element.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true, composed: true }));
  element.blur();
  return { success: true, cleared: true, value: element.value, selector };
}

if (tagName === 'input' && (type === 'checkbox' || type === 'radio')) {
  if (element.checked) {
    const checkedSetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'checked')?.set;
    if (checkedSetter) checkedSetter.call(element, false);
    element.dispatchEvent(new Event('click', { bubbles: true, cancelable: true, composed: true }));
    element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
  }
  element.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true, composed: true }));
  element.blur();
  return { success: true, cleared: true, checked: element.checked, selector };
}

const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')?.set
  || Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
  || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;

if (!setter) return { success: false, error: 'Cannot get value setter', selector };

setter.call(element, '');
element.dispatchEvent(new Event('beforeinput', { bubbles: true, cancelable: true, composed: true }));
element.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, composed: true, inputType: 'deleteContentBackward', data: null }));
element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
element.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true, composed: true }));
element.blur();

return { success: true, cleared: true, value: element.value, selector };
`.replace(/\n/g, ' ');

    const result = await runAgentBrowser(['eval', '--stdin'], wrapJS(jsCode));
    return { success: true, cleared: true, selector, result };
  }
};

const reactFillMultiple = {
  name: 'react_fill_multiple',
  description: '使用 agent-browser 批量填写多个 React 表单字段',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      fields: {
        type: 'array',
        description: '数组 of {selector, value}'
      }
    },
    required: ['fields']
  },

  handler: async (params) => {
    const { fields } = params;

    logger.debug('React Fill Multiple: Filling multiple fields', { count: fields.length });

    if (!fields || !Array.isArray(fields)) {
      throw new Error('fields must be an array');
    }

    const fieldsJson = JSON.stringify(fields).replace(/'/g, "\\'").replace(/\\/g, '\\\\');
    const jsCode = `
const getInputType = (element) => (element.getAttribute('type') || element.type || '').toLowerCase();
const describeElement = (element) => {
  const tagName = (element.tagName || '').toLowerCase();
  const type = getInputType(element);
  const name = element.name || '';
  const id = element.id || '';
  const placeholder = element.placeholder || '';
  const label = element.labels && element.labels[0] ? element.labels[0].innerText.trim() : '';
  return [tagName, type && ('type=' + type), id && ('id=' + id), name && ('name=' + name), label && ('label=' + label), placeholder && ('placeholder=' + placeholder)].filter(Boolean).join(' | ');
};
const validateFieldFilled = (element, expectedValue) => {
  const tagName = element.tagName.toLowerCase();
  if (tagName === 'select') return element.value === expectedValue;
  if (tagName === 'input') {
    const type = getInputType(element);
    if (type === 'checkbox' || type === 'radio') return element.checked === !!expectedValue;
  }
  return element.value === expectedValue;
};
const fields = JSON.parse('${fieldsJson}');
const results = [];

for (const field of fields) {
  const element = document.querySelector(field.selector);
  if (!element) {
    results.push({ selector: field.selector, success: false, error: 'Element not found' });
    continue;
  }

  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')?.set 
    || Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set 
    || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
  
  if (!setter) {
    results.push({ selector: field.selector, success: false, error: 'Cannot get value setter' });
    continue;
  }

  element.focus();
  setter.call(element, '');
  setter.call(element, field.value);

  element.dispatchEvent(new Event('beforeinput', { bubbles: true, cancelable: true, composed: true }));
  element.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: field.value }));
  element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
  element.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true, composed: true }));
  element.blur();

  const filledOk = validateFieldFilled(element, field.value);
  results.push({ selector: field.selector, value: element.value, success: filledOk, expected: field.value, description: describeElement(element) });
}

const failed = results.filter(item => item.success === false);
return { success: true, results, failedCount: failed.length, failedFields: failed };
`.replace(/\n/g, ' ');

    const result = await runAgentBrowser(['eval', '--stdin'], wrapJS(jsCode));
    return { success: true, result };
  }
};

const reactClearAll = {
  name: 'react_clear_all',
  description: '使用 agent-browser 清空所有 React 表单字段',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {}
  },

  handler: async () => {
    logger.debug('React Clear All: Clearing all form fields');

    const jsCode = `
const getInputType = (element) => (element.getAttribute('type') || element.type || '').toLowerCase();
const describeElement = (element) => {
  const tagName = (element.tagName || '').toLowerCase();
  const type = getInputType(element);
  const name = element.name || '';
  const id = element.id || '';
  const placeholder = element.placeholder || '';
  const label = element.labels && element.labels[0] ? element.labels[0].innerText.trim() : '';
  return [tagName, type && ('type=' + type), id && ('id=' + id), name && ('name=' + name), label && ('label=' + label), placeholder && ('placeholder=' + placeholder)].filter(Boolean).join(' | ');
};
const validateFieldCleared = (element) => {
  const tagName = element.tagName.toLowerCase();
  if (tagName === 'select') {
    if (element.multiple) return Array.from(element.selectedOptions || []).length === 0;
    return element.value === '' || element.selectedIndex <= 0;
  }
  if (tagName === 'input') {
    const type = getInputType(element);
    if (type === 'checkbox' || type === 'radio') return element.checked === false;
  }
  return element.value === '';
};
let cleared = 0;
const results = [];

const fields = Array.from(document.querySelectorAll('input, textarea, select'));

for (const element of fields) {
  try {
    if (element.disabled || element.readOnly) continue;

    const tagName = element.tagName.toLowerCase();
    const type = (element.getAttribute('type') || element.type || '').toLowerCase();

    element.focus();

    if (tagName === 'select') {
      const hasEmptyOption = Array.from(element.options || []).some(opt => opt.value === '');
      if (element.multiple) {
        Array.from(element.options || []).forEach(opt => { opt.selected = false; });
      } else if (hasEmptyOption) {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')?.set;
        if (setter) setter.call(element, '');
      } else if (element.options && element.options.length > 0) {
        element.selectedIndex = 0;
      }
      element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
      element.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true, composed: true }));
      element.blur();
      cleared++;
      results.push({ selector: element.name || element.id || tagName, cleared: true, value: element.value });
      continue;
    }

    if (tagName === 'input' && (type === 'checkbox' || type === 'radio')) {
      if (element.checked) {
        const checkedSetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'checked')?.set;
        if (checkedSetter) checkedSetter.call(element, false);
        element.dispatchEvent(new Event('click', { bubbles: true, cancelable: true, composed: true }));
        element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
        cleared++;
      }
      element.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true, composed: true }));
      element.blur();
      results.push({ selector: element.name || element.id || tagName, cleared: true, checked: element.checked });
      continue;
    }

    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')?.set
      || Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
      || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;

    if (!setter) continue;

    const previousValue = element.value;
    setter.call(element, '');
    element.dispatchEvent(new Event('beforeinput', { bubbles: true, cancelable: true, composed: true }));
    element.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, composed: true, inputType: 'deleteContentBackward', data: null }));
    element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
    element.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true, composed: true }));
    element.blur();
    const clearedOk = validateFieldCleared(element);
    if (clearedOk) cleared++;
    results.push({ selector: element.name || element.id || tagName, cleared: clearedOk, previousValue, value: element.value, description: describeElement(element) });
  } catch (e) {
    results.push({ selector: element.name || element.id || element.tagName.toLowerCase(), cleared: false, error: e.message, description: describeElement(element) });
  }
}

const failed = results.filter(item => item.cleared === false);
return { success: true, cleared: cleared + ' elements', failedCount: failed.length, failedFields: failed, details: results };
`.replace(/\n/g, ' ');

    const result = await runAgentBrowser(['eval', '--stdin'], wrapJS(jsCode));
    return { success: true, result };
  }
};

const browserNavigate = {
  name: 'browser_navigate',
  description: '使用 agent-browser 导航到 URL',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      url: {
        type: 'string',
        description: '目标 URL'
      },
      wait: {
        type: 'string',
        description: '等待策略 (如 networkidle, load)'
      }
    },
    required: ['url']
  },

  handler: async (params) => {
    const { url, wait = 'networkidle' } = params;
    const result = await runAgentBrowser(['open', url]);
    if (wait) {
      const waitResult = await runAgentBrowser(['wait', '--load', wait]);
      const snapshotResult = await runAgentBrowser(['snapshot', '-i']);
      return { success: true, url, waitResult, snapshot: snapshotResult };
    }
    return { success: true, url, result };
  }
};

const browserSnapshot = {
  name: 'browser_snapshot',
  description: '使用 agent-browser 获取页面快照（包含可交互元素的 refs）',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      options: {
        type: 'string',
        description: '额外选项（如 -i 交互元素, -c 紧凑模式）'
      }
    }
  },

  handler: async (params) => {
    const { options = '-i' } = params;
    const args = ['snapshot', ...options.split(' ')];
    const result = await runAgentBrowser(args);
    return { success: true, snapshot: result };
  }
};

const browserClick = {
  name: 'browser_click',
  description: '使用 agent-browser 点击元素',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      target: {
        type: 'string',
        description: 'CSS 选择器或 @ref'
      },
      ref: {
        type: 'string',
        description: '元素 ref (如 e20)'
      },
      newTab: {
        type: 'boolean',
        description: '是否在新标签页打开'
      }
    },
    required: []
  },

  handler: async (params) => {
    const { target, ref, newTab = false } = params;
    const clickTarget = target || (ref ? '@' + ref : null);
    
    if (!clickTarget) throw new Error('target or ref is required');
    
    const args = ['click', clickTarget];
    if (newTab) args.push('--new-tab');
    const result = await runAgentBrowser(args);
    return { success: true, target: clickTarget, result };
  }
};

const browserScreenshot = {
  name: 'browser_screenshot',
  description: '使用 agent-browser 截图',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description: '保存路径'
      },
      full: {
        type: 'boolean',
        description: '是否截取整页'
      },
      annotate: {
        type: 'boolean',
        description: '是否标注元素'
      }
    }
  },

  handler: async (params) => {
    const { path = '', full = false, annotate = false } = params;
    const args = ['screenshot'];
    if (path) args.push(path);
    if (full) args.push('--full');
    if (annotate) args.push('--annotate');
    const result = await runAgentBrowser(args);
    return { success: true, result };
  }
};

const browserWait = {
  name: 'browser_wait',
  description: '使用 agent-browser 等待元素或条件',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      target: {
        type: 'string',
        description: '选择器或 @ref 或时间(ms)'
      },
      state: {
        type: 'string',
        description: '等待状态 (hidden, visible)'
      },
      text: {
        type: 'string',
        description: '等待文本出现'
      },
      url: {
        type: 'string',
        description: '等待 URL 匹配'
      }
    }
  },

  handler: async (params) => {
    const args = ['wait'];
    if (params.selector) args.push(params.selector);
    else if (params.target) args.push(params.target);
    else if (params.ref) args.push('@' + params.ref);
    else args.push('3000'); // 默认等待3秒
    
    if (params.state) args.push('--state', params.state);
    if (params.text) args.push('--text', params.text);
    if (params.url) args.push('--url', params.url);
    const result = await runAgentBrowser(args);
    return { success: true, result };
  }
};

const reactSelect = {
  name: 'react_select',
  description: '使用 agent-browser 选择下拉框选项，触发 React 合成事件确保数据落库',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      selector: {
        type: 'string',
        description: 'CSS 选择器或 @ref'
      },
      ref: {
        type: 'string',
        description: '元素 ref (如 e20)'
      },
      value: {
        type: 'string',
        description: '要选择的值'
      },
      label: {
        type: 'string',
        description: '要选择的选项文本'
      }
    },
    required: []
  },

  handler: async (params) => {
    const { selector, ref, value, label } = params;
    const target = selector || (ref ? '@' + ref : null);

    logger.debug('React Select: Selecting option', { target, value, label });

    if (!target) throw new Error('selector or ref is required');

    let cssSelector = target;
    if (target.startsWith('@')) {
      const snapshotResult = await runAgentBrowser(['snapshot', '-i']);
      const refMatch = snapshotResult.match(new RegExp(`([a-z]+)\\s+\\[.*ref=${ref}[^\\]]*\\]`));
      if (refMatch) {
        cssSelector = refMatch[1];
      }
      if (cssSelector === target) throw new Error(`Cannot resolve ref ${ref} to CSS selector`);
    }

    const escapedValue = (value || '').replace(/'/g, "\\'").replace(/\\/g, '\\\\');
    const escapedLabel = (label || '').replace(/'/g, "\\'").replace(/\\/g, '\\\\');

    const jsCode = `
(() => {
const selector = '${cssSelector}';
const targetValue = '${escapedValue}';
const targetLabel = '${escapedLabel}';
const element = document.querySelector(selector);
if (!element) return { success: false, error: 'Element not found: ' + selector };

const tagName = element.tagName.toLowerCase();
if (tagName !== 'select') return { success: false, error: 'Element is not a select' };

element.focus();

let optionToSelect = null;
if (targetValue) {
  optionToSelect = Array.from(element.options).find(opt => opt.value === targetValue);
} else if (targetLabel) {
  optionToSelect = Array.from(element.options).find(opt => opt.textContent.trim() === targetLabel || opt.textContent.includes(targetLabel));
}

if (!optionToSelect) return { success: false, error: 'Option not found', targetValue, targetLabel };

optionToSelect.selected = true;

const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')?.set;
if (setter) setter.call(element, optionToSelect.value);

element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
element.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true, composed: true }));
element.blur();

return { success: true, action: 'selected', selector, value: element.value, text: element.options[element.selectedIndex]?.text };
})();
`.replace(/\n/g, ' ');

    const result = await runAgentBrowser(['eval', '--stdin'], wrapJS(jsCode));
    return { success: true, action: 'react_select_success', target, value, label, result };
  }
};

const reactCheck = {
  name: 'react_check',
  description: '使用 agent-browser 选中复选框或单选框，触发 React 合成事件确保数据落库',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      selector: {
        type: 'string',
        description: 'CSS 选择器或 @ref'
      },
      ref: {
        type: 'string',
        description: '元素 ref (如 e20)'
      }
    },
    required: []
  },

  handler: async (params) => {
    const { selector, ref } = params;
    const target = selector || (ref ? '@' + ref : null);

    logger.debug('React Check: Checking checkbox/radio', { target });

    if (!target) throw new Error('selector or ref is required');

    let cssSelector = target;
    if (target.startsWith('@')) {
      const snapshotResult = await runAgentBrowser(['snapshot', '-i']);
      const refMatch = snapshotResult.match(new RegExp(`([a-z]+)\\s+\\[.*ref=${ref}[^\\]]*\\]`));
      if (refMatch) {
        cssSelector = refMatch[1];
      }
      if (cssSelector === target) throw new Error(`Cannot resolve ref ${ref} to CSS selector`);
    }

    const jsCode = `
(() => {
const selector = '${cssSelector}';
const element = document.querySelector(selector);
if (!element) return { success: false, error: 'Element not found: ' + selector };

const tagName = element.tagName.toLowerCase();
const type = (element.getAttribute('type') || element.type || '').toLowerCase();
if (tagName !== 'input' || (type !== 'checkbox' && type !== 'radio')) {
  return { success: false, error: 'Element is not a checkbox or radio' };
}

if (element.checked) return { success: true, action: 'already_checked', selector };

element.focus();
element.click();

const checkedSetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'checked')?.set;
if (checkedSetter) checkedSetter.call(element, true);

element.dispatchEvent(new Event('click', { bubbles: true, cancelable: true, composed: true }));
element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
element.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true, composed: true }));
element.blur();

return { success: true, action: 'checked', selector, checked: element.checked };
})();
`.replace(/\n/g, ' ');

    const result = await runAgentBrowser(['eval', '--stdin'], wrapJS(jsCode));
    return { success: true, action: 'react_check_success', target, result };
  }
};

const reactUncheck = {
  name: 'react_uncheck',
  description: '使用 agent-browser 取消选中复选框或单选框，触发 React 合成事件确保数据落库',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      selector: {
        type: 'string',
        description: 'CSS 选择器或 @ref'
      },
      ref: {
        type: 'string',
        description: '元素 ref (如 e20)'
      }
    },
    required: []
  },

  handler: async (params) => {
    const { selector, ref } = params;
    const target = selector || (ref ? '@' + ref : null);

    logger.debug('React Uncheck: Unchecking checkbox/radio', { target });

    if (!target) throw new Error('selector or ref is required');

    let cssSelector = target;
    if (target.startsWith('@')) {
      const snapshotResult = await runAgentBrowser(['snapshot', '-i']);
      const refMatch = snapshotResult.match(new RegExp(`([a-z]+)\\s+\\[.*ref=${ref}[^\\]]*\\]`));
      if (refMatch) {
        cssSelector = refMatch[1];
      }
      if (cssSelector === target) throw new Error(`Cannot resolve ref ${ref} to CSS selector`);
    }

    const jsCode = `
(() => {
const selector = '${cssSelector}';
const element = document.querySelector(selector);
if (!element) return { success: false, error: 'Element not found: ' + selector };

const tagName = element.tagName.toLowerCase();
const type = (element.getAttribute('type') || element.type || '').toLowerCase();
if (tagName !== 'input' || (type !== 'checkbox' && type !== 'radio')) {
  return { success: false, error: 'Element is not a checkbox or radio' };
}

if (!element.checked) return { success: true, action: 'already_unchecked', selector };

element.focus();
element.click();

const checkedSetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'checked')?.set;
if (checkedSetter) checkedSetter.call(element, false);

element.dispatchEvent(new Event('click', { bubbles: true, cancelable: true, composed: true }));
element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
element.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true, composed: true }));
element.blur();

return { success: true, action: 'unchecked', selector, checked: element.checked };
})();
`.replace(/\n/g, ' ');

    const result = await runAgentBrowser(['eval', '--stdin'], wrapJS(jsCode));
    return { success: true, action: 'react_uncheck_success', target, result };
  }
};

export default {
  reactFill,
  reactClear,
  reactFillMultiple,
  reactClearAll,
  reactSelect,
  reactCheck,
  reactUncheck,
  browserNavigate,
  browserSnapshot,
  browserClick,
  browserScreenshot,
  browserWait
};