import mcpClient from '../core/mcpClient.js';
import logger from '../utils/logger.js';

function getNativeValueSetter(element) {
  const inputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  const textareaSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
  return inputSetter || textareaSetter;
}

function triggerReactEvents(element) {
  const inputEvent = new Event('input', { bubbles: true });
  const changeEvent = new Event('change', { bubbles: true });
  const blurEvent = new Event('blur', { bubbles: true });

  element.dispatchEvent(inputEvent);
  element.dispatchEvent(changeEvent);
  element.dispatchEvent(blurEvent);
  element.blur();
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

      const script = `() => {
        var el = document.querySelector('${selector}');
        if (!el) return { success: false, error: 'Element not found: ${selector}' };
        el.value = '${value}';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.dispatchEvent(new Event('blur', { bubbles: true }));
        return { success: true, action: 'filled', selector: '${selector}', value: '${value}', elementValue: el.value };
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

      const script = `() => {
        const element = document.querySelector('${selector}');
        if (!element) {
          return { success: false, error: 'Element not found: ${selector}' };
        }

        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set 
          || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
        
        if (!setter) {
          return { success: false, error: 'Cannot get value setter' };
        }

        element.focus();
        setter.call(element, '');

        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
        element.dispatchEvent(new Event('blur', { bubbles: true }));
        element.blur();

        return { success: true, cleared: true, value: element.value, selector: '${selector}' };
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
        
        return { success: true, results, fallback: true };
      }

      const [server, tool] = evalTool.split('/');

      const fieldsJson = JSON.stringify(fields);

      const script = `() => {
        const fields = JSON.parse('${fieldsJson.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}');
        const results = [];

        for (const field of fields) {
          const element = document.querySelector(field.selector);
          if (!element) {
            results.push({ selector: field.selector, success: false, error: 'Element not found' });
            continue;
          }

          const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set 
            || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
          
          if (!setter) {
            results.push({ selector: field.selector, success: false, error: 'Cannot get value setter' });
            continue;
          }

          element.focus();
          setter.call(element, '');
          setter.call(element, field.value);

          element.dispatchEvent(new Event('input', { bubbles: true }));
          element.dispatchEvent(new Event('change', { bubbles: true }));
          element.dispatchEvent(new Event('blur', { bubbles: true }));
          element.blur();

          results.push({ selector: field.selector, value: element.value, success: true });
        }

        return { success: true, results };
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
        
        return { success: true, results, fallback: true };
      }

      const [server, tool] = evalTool.split('/');

      const script = `() => {
        let cleared = 0;
        
        // 清除所有类型的 input（排除 hidden, checkbox, radio, file）
        const inputs = document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea');
        
        for (const element of inputs) {
          try {
            // 跳过只读或禁用的元素
            if (element.readOnly || element.disabled) continue;
            
            const inputSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
            const textareaSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
            const setter = inputSetter || textareaSetter;
            
            if (setter) {
              element.focus();
              setter.call(element, '');
              element.dispatchEvent(new Event('input', { bubbles: true }));
              element.dispatchEvent(new Event('change', { bubbles: true }));
              element.dispatchEvent(new Event('blur', { bubbles: true }));
              element.blur();
              cleared++;
            }
          } catch (e) {
            console.error('Error clearing element:', e);
          }
        }
        
        // 清除 select 元素（选择第一个选项）
        const selects = document.querySelectorAll('select');
        for (const element of selects) {
          try {
            if (element.readOnly || element.disabled) continue;
            if (element.options && element.options.length > 0) {
              element.focus();
              element.selectedIndex = 0;
              element.dispatchEvent(new Event('change', { bubbles: true }));
              element.dispatchEvent(new Event('blur', { bubbles: true }));
              element.blur();
              cleared++;
            }
          } catch (e) {
            console.error('Error clearing select:', e);
          }
        }
        
        return { success: true, cleared: cleared + ' elements' };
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
