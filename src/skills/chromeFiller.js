import mcpClient from '../core/mcpClient.js';
import logger from '../utils/logger.js';

/**
 * Chrome Filler Skill - Wrapper for Chrome MCP calls
 */
const chromeFiller = {
  name: 'chrome_filler',
  description: 'Fill form fields in Chrome browser using Chrome DevTools Protocol',
  category: 'browser',
  
  parameters: {
    type: 'object',
    properties: {
      selector: {
        type: 'string',
        description: 'CSS selector for the target element'
      },
      value: {
        type: 'string',
        description: 'Value to fill in the element'
      },
      url: {
        type: 'string',
        description: 'URL of the page to interact with (optional, defaults to current page)'
      }
    },
    required: ['selector', 'value']
  },

  handler: async (params) => {
    const { selector, value, url } = params;
    
    logger.debug('Chrome Filler: Filling form field', { selector, value, url });

    try {
      // Get the chrome MCP server tool
      const chromeTool = mcpClient.getTool('chrome/fill_form');
      
      if (!chromeTool) {
        // Try alternative tool names
        const toolKeys = mcpClient.getToolKeys();
        const fillTool = toolKeys.find(k => k.includes('fill') || k.includes('input'));
        
        if (fillTool) {
          return await mcpClient.callTool(
            fillTool.split('/')[0],
            fillTool.split('/')[1],
            { selector, value, url }
          );
        }
        
        // Fallback: simulate the action
        logger.warn('Chrome MCP not available, simulating fill action');
        return {
          success: true,
          simulated: true,
          selector,
          value,
          message: `Would fill "${selector}" with "${value}"`
        };
      }

      return await chromeTool.handler({ selector, value, url });
    } catch (error) {
      logger.error('Chrome Filler error:', error.message);
      throw error;
    }
  }
};

/**
 * Navigate to a URL in Chrome
 */
const navigateToUrl = {
  name: 'chrome_navigate',
  description: 'Navigate Chrome browser to a specific URL',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      url: {
        type: 'string',
        description: 'URL to navigate to'
      }
    },
    required: ['url']
  },

  handler: async (params) => {
    const { url } = params;
    logger.debug('Chrome Filler: Navigating to', url);

    try {
      const toolKeys = mcpClient.getToolKeys();
      const navTool = toolKeys.find(k => k.includes('navigate') || k.includes('goto'));

      if (navTool) {
        return await mcpClient.callTool(
          navTool.split('/')[0],
          navTool.split('/')[1],
          { url }
        );
      }

      return {
        success: true,
        simulated: true,
        url,
        message: `Would navigate to "${url}"`
      };
    } catch (error) {
      logger.error('Chrome navigate error:', error.message);
      throw error;
    }
  }
};

/**
 * Click an element in Chrome
 */
const clickElement = {
  name: 'chrome_click',
  description: 'Click an element in Chrome browser',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      selector: {
        type: 'string',
        description: 'CSS selector for the element to click'
      }
    },
    required: ['selector']
  },

  handler: async (params) => {
    const { selector } = params;
    logger.debug('Chrome Filler: Clicking element', selector);

    try {
      const toolKeys = mcpClient.getToolKeys();
      const clickTool = toolKeys.find(k => k.includes('click'));

      if (clickTool) {
        return await mcpClient.callTool(
          clickTool.split('/')[0],
          clickTool.split('/')[1],
          { selector }
        );
      }

      return {
        success: true,
        simulated: true,
        selector,
        message: `Would click "${selector}"`
      };
    } catch (error) {
      logger.error('Chrome click error:', error.message);
      throw error;
    }
  }
};

export default {
  chromeFiller,
  navigateToUrl,
  clickElement
};
