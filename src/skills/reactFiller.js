import mcpClient from '../core/mcpClient.js';
import logger from '../utils/logger.js';

function getPrototypeSetter(element, propertyName) {
  let proto = Object.getPrototypeOf(element);

  while (proto) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, propertyName);
    if (descriptor?.set) {
      return descriptor.set;
    }
    proto = Object.getPrototypeOf(proto);
  }

  return null;
}

function setReactValue(element, value) {
  const setter = getPrototypeSetter(element, 'value');
  if (!setter) {
    throw new Error('Cannot get value setter');
  }

  setter.call(element, value);
}

function setReactChecked(element, checked) {
  const setter = getPrototypeSetter(element, 'checked');
  if (!setter) {
    throw new Error('Cannot get checked setter');
  }

  setter.call(element, checked);
}

function dispatchReactEvents(element, options = {}) {
  const { inputType = 'insertText', data = null, skipInput = false, skipChange = false } = options;

  if (!skipInput) {
    const inputEvent = typeof InputEvent === 'function'
      ? new InputEvent('input', { bubbles: true, cancelable: true, composed: true, inputType, data })
      : new Event('input', { bubbles: true, cancelable: true, composed: true });
    element.dispatchEvent(inputEvent);
  }

  if (!skipChange) {
    element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
  }

  element.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true, composed: true }));
  element.blur();
}

function triggerReactEvents(element) {
  dispatchReactEvents(element);
}

function getInputType(element) {
  const type = (element.getAttribute('type') || element.type || '').toLowerCase();
  return type;
}

function isTextLikeField(element) {
  if (!element || !element.tagName) return false;

  const tagName = element.tagName.toLowerCase();
  if (tagName === 'textarea') return true;
  if (tagName !== 'input') return false;

  const type = getInputType(element);
  return !['checkbox', 'radio', 'file', 'hidden', 'button', 'submit', 'reset', 'image'].includes(type);
}

function clearReactField(element) {
  if (!element || element.disabled || element.readOnly) {
    return { success: false, skipped: true, reason: 'disabled-or-readonly' };
  }

  const tagName = element.tagName.toLowerCase();

  if (tagName === 'select') {
    const previousValue = element.value;
    const hasEmptyOption = Array.from(element.options || []).some(option => option.value === '');

    if (element.multiple) {
      Array.from(element.options || []).forEach(option => {
        option.selected = false;
      });
    } else if (hasEmptyOption) {
      setReactValue(element, '');
    } else if (element.options && element.options.length > 0) {
      element.selectedIndex = 0;
    }

    dispatchReactEvents(element, { skipInput: true });
    return { success: true, value: element.value, previousValue };
  }

  if (tagName === 'input') {
    const type = getInputType(element);

    if (type === 'checkbox' || type === 'radio') {
      if (element.checked) {
        setReactChecked(element, false);
        element.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }));
        dispatchReactEvents(element, { skipInput: true });
      }
      return { success: true, value: element.checked };
    }

    if (['file', 'button', 'submit', 'reset', 'image', 'hidden'].includes(type)) {
      return { success: false, skipped: true, reason: `unsupported-input-type:${type}` };
    }
  }

  const previousValue = element.value;
  setReactValue(element, '');
  dispatchReactEvents(element, { inputType: 'deleteContentBackward', data: null });
  return { success: true, value: element.value, previousValue };
}

function describeElement(element) {
  if (!element) return 'unknown';

  const tagName = (element.tagName || '').toLowerCase();
  const type = (element.getAttribute?.('type') || element.type || '').toLowerCase();
  const name = element.name || '';
  const id = element.id || '';
  const placeholder = element.placeholder || '';
  const label = element.labels && element.labels[0] ? element.labels[0].innerText.trim() : '';

  return [tagName, type && `type=${type}`, id && `id=${id}`, name && `name=${name}`, label && `label=${label}`, placeholder && `placeholder=${placeholder}`]
    .filter(Boolean)
    .join(' | ');
}

function collectFieldTargets() {
  const selector = 'input, textarea, select';
  const elements = Array.from(document.querySelectorAll(selector));

  return elements
    .filter((element) => !element.disabled && !element.readOnly)
    .map((element) => ({
      element,
      selector: element.id ? `#${CSS.escape(element.id)}` : element.name ? `${element.tagName.toLowerCase()}[name="${element.name.replace(/"/g, '\\"')}"]` : null,
      description: describeElement(element)
    }));
}

function validateFieldCleared(element) {
  const tagName = element.tagName.toLowerCase();
  if (tagName === 'select') {
    if (element.multiple) {
      return Array.from(element.selectedOptions || []).length === 0;
    }
    return element.value === '' || element.selectedIndex <= 0;
  }

  if (tagName === 'input') {
    const type = getInputType(element);
    if (type === 'checkbox' || type === 'radio') {
      return element.checked === false;
    }
  }

  return element.value === '';
}

function validateFieldFilled(element, expectedValue) {
  const tagName = element.tagName.toLowerCase();
  if (tagName === 'select') {
    return element.value === expectedValue;
  }

  if (tagName === 'input') {
    const type = getInputType(element);
    if (type === 'checkbox' || type === 'radio') {
      return element.checked === Boolean(expectedValue);
    }
  }

  return element.value === expectedValue;
}

const reactFill = {
  name: 'react_fill',
  description: 'Fill React form fields with proper event simulation (onChange + onBlur)',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      selector: {
        type: 'string',
        description: 'CSS selector for the target input/textarea element'
      },
      value: {
        type: 'string',
        description: 'Value to fill in the element'
      }
    },
    required: ['selector', 'value']
  },

  handler: async (params) => {
    const { selector, value } = params;

    logger.debug('React Fill: Filling with event simulation', { selector, value });

    if (!selector) {
      throw new Error('selector is required');
    }
    if (!value && value !== '') {
      throw new Error('value is required');
    }

    try {
      const toolKeys = mcpClient.getToolKeys();
      const evalTool = toolKeys.find(k => k.includes('evaluate_script') || k.includes('eval'));

      if (!evalTool) {
        logger.warn('evaluate_script tool not found, falling back to standard fill');
        const fillTool = toolKeys.find(k => k.includes('fill') || k.includes('input'));
        if (fillTool) {
          const result = await mcpClient.callTool(
            fillTool.split('/')[0],
            fillTool.split('/')[1],
            { selector, value }
          );
          return { success: true, action: 'filled', selector, value, result };
        }
        throw new Error('No suitable tool found for form filling');
      }

      const [server, tool] = evalTool.split('/');
      const selectorJson = JSON.stringify(selector);
      const valueJson = JSON.stringify(value);

      const script = `() => {
        const selector = ${selectorJson};
        const value = ${valueJson};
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
      }`;

      const result = await mcpClient.callTool(server, tool, { function: script });
      return { ...result, action: 'react_fill_success', selector, value };
    } catch (error) {
      logger.error('React Fill error:', error.message);
      throw error;
    }
  }
};

const reactClear = {
  name: 'react_clear',
  description: 'Clear React form fields with proper event simulation (onChange + onBlur)',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      selector: {
        type: 'string',
        description: 'CSS selector for the target input/textarea element'
      }
    },
    required: ['selector']
  },

  handler: async (params) => {
    const { selector } = params;

    logger.debug('React Clear: Clearing with event simulation', { selector });

    try {
      const toolKeys = mcpClient.getToolKeys();
      const evalTool = toolKeys.find(k => k.includes('evaluate_script') || k.includes('eval'));

      if (!evalTool) {
        logger.warn('evaluate_script tool not found, falling back to standard clear');
        const clearTool = toolKeys.find(k => k.includes('clear'));
        if (clearTool) {
          return await mcpClient.callTool(
            clearTool.split('/')[0],
            clearTool.split('/')[1],
            { selector }
          );
        }
        throw new Error('No suitable tool found for form clearing');
      }

      const [server, tool] = evalTool.split('/');
      const selectorJson = JSON.stringify(selector);

      const script = `() => {
        const selector = ${selectorJson};
        const element = document.querySelector(selector);
        if (!element) {
          return { success: false, error: 'Element not found: ' + selector };
        }

        const tagName = element.tagName.toLowerCase();
        const type = (element.getAttribute('type') || element.type || '').toLowerCase();

        if (element.disabled || element.readOnly) {
          return { success: false, skipped: true, reason: 'disabled-or-readonly', selector };
        }

        element.focus();

        if (tagName === 'select') {
          const hasEmptyOption = Array.from(element.options || []).some(option => option.value === '');
          if (element.multiple) {
            Array.from(element.options || []).forEach(option => { option.selected = false; });
          } else if (hasEmptyOption) {
            const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')?.set;
            if (!setter) return { success: false, error: 'Cannot get value setter', selector };
            setter.call(element, '');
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
            if (!checkedSetter) return { success: false, error: 'Cannot get checked setter', selector };
            checkedSetter.call(element, false);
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

        if (!setter) {
          return { success: false, error: 'Cannot get value setter', selector };
        }

        if (typeof element.setSelectionRange === 'function' && typeof element.value === 'string') {
          try {
            element.setSelectionRange(0, element.value.length);
          } catch (e) {
            // ignore selection errors
          }
        }

        setter.call(element, '');
        element.dispatchEvent(new Event('beforeinput', { bubbles: true, cancelable: true, composed: true }));
        element.dispatchEvent(new InputEvent('input', { bubbles: true, cancelable: true, composed: true, inputType: 'deleteContentBackward', data: null }));
        element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true, composed: true }));
        element.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true, composed: true }));
        element.blur();

        return { success: true, cleared: true, value: element.value, selector };
      }`;

      return await mcpClient.callTool(server, tool, { function: script });
    } catch (error) {
      logger.error('React Clear error:', error.message);
      throw error;
    }
  }
};

const reactFillMultiple = {
  name: 'react_fill_multiple',
  description: 'Fill multiple React form fields at once with proper event simulation',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      fields: {
        type: 'array',
        description: 'Array of {selector, value} objects'
      }
    },
    required: ['fields']
  },

  handler: async (params) => {
    const { fields } = params;

    logger.debug('React Fill Multiple: Filling multiple fields', { count: fields.length });

    try {
      if (!fields || !Array.isArray(fields)) {
        logger.error('react_fill_multiple: fields 参数必须是数组');
        return { success: false, error: 'fields 参数必须是数组，例如: [{"selector": "#id", "value": "值"}]' };
      }

      const toolKeys = mcpClient.getToolKeys();
      const evalTool = toolKeys.find(k => k.includes('evaluate_script') || k.includes('eval'));
      const fillTool = toolKeys.find(k => k.includes('fill') || k.includes('input'));

      if (!evalTool && !fillTool) {
        throw new Error('evaluate_script tool not found');
      }

      const formatSummary = (label, payload) => {
        const failedFields = Array.isArray(payload?.failedFields) ? payload.failedFields : [];
        const total = Array.isArray(payload?.results) ? payload.results.length : failedFields.length;
        const successCount = Math.max(0, total - failedFields.length);
        const failedLines = failedFields.length
          ? failedFields.map((item, index) => {
              const reason = item.error || (item.success === false ? '未通过校验' : '未知原因');
              const desc = item.description || item.selector || `字段${index + 1}`;
              return `${index + 1}. ${desc} - ${reason}`;
            }).join('\n')
          : '无';

        return {
          total,
          successCount,
          failedCount: failedFields.length,
          text: `${label}执行完成：共处理 ${total} 个字段，成功 ${successCount} 个，失败 ${failedFields.length} 个。\n失败字段：\n${failedLines}`
        };
      };

      if (!evalTool) {
        logger.warn('evaluate_script tool not found, falling back to standard fill');
        const [server, tool] = fillTool.split('/');
        const results = [];
        
        for (const field of fields) {
          try {
            const result = await mcpClient.callTool(server, tool, { selector: field.selector, value: field.value });
            results.push({ selector: field.selector, value: field.value, success: true, result });
          } catch (e) {
            results.push({ selector: field.selector, success: false, error: e.message });
          }
        }
        
        const summary = formatSummary('逐字段填写', { results, failedFields: results.filter(item => item.success === false) });
        return { success: true, results, fallback: true, summary: summary.text, failedCount: summary.failedCount, failedFields: results.filter(item => item.success === false) };
      }

      const [server, tool] = evalTool.split('/');
      const fieldsJson = JSON.stringify(fields);

      const script = `() => {
        const getInputType = (element) => (element.getAttribute('type') || element.type || '').toLowerCase();
        const describeElement = (element) => {
          const tagName = (element.tagName || '').toLowerCase();
          const type = getInputType(element);
          const name = element.name || '';
          const id = element.id || '';
          const placeholder = element.placeholder || '';
          const label = element.labels && element.labels[0] ? element.labels[0].innerText.trim() : '';
          return [tagName, type && ('type=' + type), id && ('id=' + id), name && ('name=' + name), label && ('label=' + label), placeholder && ('placeholder=' + placeholder)]
            .filter(Boolean)
            .join(' | ');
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
        const fields = JSON.parse('${fieldsJson.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}');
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
        const summary = formatSummary('逐字段填写', { results, failedFields: failed });
        return { success: true, results, failedCount: failed.length, failedFields: failed, summary: summary.text };
      }`;

      return await mcpClient.callTool(server, tool, { function: script });
    } catch (error) {
      logger.error('React Fill Multiple error:', error.message);
      throw error;
    }
  }
};

const reactClearAll = {
  name: 'react_clear_all',
  description: 'Clear ALL React form fields (input and textarea) with event simulation',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {}
  },

  handler: async () => {
    logger.debug('React Clear All: Clearing all form fields');

    try {
      const toolKeys = mcpClient.getToolKeys();
      const evalTool = toolKeys.find(k => k.includes('evaluate_script') || k.includes('eval'));
      const clearTool = toolKeys.find(k => k.includes('clear'));

      if (!evalTool && !clearTool) {
        throw new Error('evaluate_script tool not found');
      }

      const formatSummary = (label, payload) => {
        const failedFields = Array.isArray(payload?.failedFields) ? payload.failedFields : [];
        const total = Array.isArray(payload?.details) ? payload.details.length : failedFields.length;
        const successCount = Math.max(0, total - failedFields.length);
        const failedLines = failedFields.length
          ? failedFields.map((item, index) => {
              const reason = item.error || (item.cleared === false ? '未通过校验' : '未知原因');
              const desc = item.description || item.selector || `字段${index + 1}`;
              return `${index + 1}. ${desc} - ${reason}`;
            }).join('\n')
          : '无';

        return {
          total,
          successCount,
          failedCount: failedFields.length,
          text: `${label}执行完成：共处理 ${total} 个字段，成功 ${successCount} 个，失败 ${failedFields.length} 个。\n失败字段：\n${failedLines}`
        };
      };

      if (!evalTool) {
        logger.warn('evaluate_script tool not found, falling back to standard clear');
        const [server, tool] = clearTool.split('/');
        const results = [];
        
        const selectors = [
          'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"])',
          'textarea',
          'select'
        ];
        
        for (const selector of selectors) {
          try {
            const result = await mcpClient.callTool(server, tool, { selector });
            results.push({ selector, success: true, result });
          } catch (e) {
            results.push({ selector, success: false, error: e.message });
          }
        }
        
        const failedFields = results.filter(item => item.success === false);
        const summary = formatSummary('逐字段清空', { details: results, failedFields });
        return { success: true, results, fallback: true, summary: summary.text, failedCount: summary.failedCount, failedFields };
      }

      const [server, tool] = evalTool.split('/');

      const script = `() => {
        const getInputType = (element) => (element.getAttribute('type') || element.type || '').toLowerCase();
        const describeElement = (element) => {
          const tagName = (element.tagName || '').toLowerCase();
          const type = getInputType(element);
          const name = element.name || '';
          const id = element.id || '';
          const placeholder = element.placeholder || '';
          const label = element.labels && element.labels[0] ? element.labels[0].innerText.trim() : '';
          return [tagName, type && ('type=' + type), id && ('id=' + id), name && ('name=' + name), label && ('label=' + label), placeholder && ('placeholder=' + placeholder)]
            .filter(Boolean)
            .join(' | ');
        };
        const validateFieldCleared = (element) => {
          const tagName = element.tagName.toLowerCase();
          if (tagName === 'select') {
            if (element.multiple) {
              return Array.from(element.selectedOptions || []).length === 0;
            }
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
              const hasEmptyOption = Array.from(element.options || []).some(option => option.value === '');
              if (element.multiple) {
                Array.from(element.options || []).forEach(option => { option.selected = false; });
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
            console.error('Error clearing element:', e);
            results.push({ selector: element.name || element.id || element.tagName.toLowerCase(), cleared: false, error: e.message, description: describeElement(element) });
          }
        }

        const failed = results.filter(item => item.cleared === false);
        const summary = formatSummary('逐字段清空', { details: results, failedFields: failed });
        return { success: true, cleared: cleared + ' elements', failedCount: failed.length, failedFields: failed, details: results, summary: summary.text };
      }`;

      return await mcpClient.callTool(server, tool, { function: script });
    } catch (error) {
      logger.error('React Clear All error:', error.message);
      throw error;
    }
  }
};

export default {
  reactFill,
  reactClear,
  reactFillMultiple,
  reactClearAll
};
