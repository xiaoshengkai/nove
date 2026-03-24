import { exec } from 'child_process';
import { promisify } from 'util';
import logger from '../utils/logger.js';
import os from 'os';

const execAsync = promisify(exec);

const SESSION_NAME = 'nova-session';

function getAgentBrowserCmd(args) {
  return `AGENT_BROWSER_HEADED=1 agent-browser --session-name ${SESSION_NAME} ${args.join(' ')}`;
}

function getSpawnEnv() {
  return { ...process.env, AGENT_BROWSER_HEADED: '1' };
}

const agentBrowserCommand = {
  name: 'agent_browser_command',
  description: '直接执行 agent-browser 命令。支持所有 agent-browser CLI 命令: open, click, fill, type, snapshot, screenshot, wait, get, find, eval, close 等。使用方式类似 agent-browser open URL 或 agent-browser fill @e1 "value"。会自动保存登录状态。',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      command: {
        type: 'string',
        description: '完整的 agent-browser 命令 (不含 "agent-browser" 前缀)'
      },
      args: {
        type: 'array',
        description: '命令参数数组'
      },
      cwd: {
        type: 'string',
        description: '工作目录'
      }
    },
    required: ['command']
  },

  handler: async (params) => {
    const { command, args = [], cwd } = params;
    
    let finalOutput = '';
    
    // 支持多命令（用 && 分隔）
    const commands = command.split('&&').map(c => c.trim()).filter(Boolean);
    
    for (const cmdPart of commands) {
      const cmdArgs = cmdPart.split(' ').filter(Boolean).concat(args);
      const cmd = getAgentBrowserCmd(cmdArgs);
      logger.debug(`Running: ${cmd}`);
      
      try {
        const options = cwd ? { cwd } : {};
        const { stdout, stderr } = await execAsync(cmd, { timeout: 60000, ...options });
        
        if (stderr && !stderr.includes('DEBUG') && !stderr.includes('⚠')) {
          logger.warn(`agent-browser stderr: ${stderr}`);
        }
        
        finalOutput += stdout + '\n';
      } catch (error) {
        logger.error(`agent-browser error: ${error.message}`);
        throw error;
      }
    }
    
    return { success: true, output: finalOutput, command };
  }
};

const browserOpen = {
  name: 'browser_open',
  description: '使用 agent-browser 打开 URL (等同于 agent-browser open)',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      url: {
        type: 'string',
        description: '要打开的 URL'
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
    
    try {
      const { spawn } = await import('child_process');
      return new Promise((resolve, reject) => {
        const child = spawn('agent-browser', ['--session-name', SESSION_NAME, 'open', url], {
          env: getSpawnEnv(),
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (data) => { stdout += data; });
        child.stderr.on('data', (data) => { stderr += data; });
        child.on('close', async (code) => {
          if (stderr && !stderr.includes('DEBUG')) {
            logger.warn(`stderr: ${stderr}`);
          }
          
          if (wait) {
            const waitChild = spawn('agent-browser', ['--session-name', SESSION_NAME, 'wait', '--load', wait], {
              env: getSpawnEnv(),
            });
            waitChild.on('close', async () => {
              const snapChild = spawn('agent-browser', ['--session-name', SESSION_NAME, 'snapshot', '-i'], {
                env: getSpawnEnv(),
              });
              let snapOut = '';
              snapChild.stdout.on('data', (d) => { snapOut += d; });
              snapChild.on('close', () => {
                resolve({ success: true, url, openOutput: stdout, snapshot: snapOut });
              });
            });
          } else {
            resolve({ success: true, url, output: stdout });
          }
        });
        child.on('error', reject);
      });
    } catch (error) {
      logger.error('browser_open error:', error.message);
      throw error;
    }
  }
};

const browserFill = {
  name: 'browser_fill',
  description: '使用 agent-browser 填写表单字段 (等同于 agent-browser fill @ref "value")',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      ref: {
        type: 'string',
        description: '元素 ref (如 e1, @e1)'
      },
      value: {
        type: 'string',
        description: '要填写的值'
      }
    },
    required: ['ref', 'value']
  },

  handler: async (params) => {
    const { ref, value } = params;
    let target = ref || '';
    target = '@' + target.replace(/@/g, '');
    
    try {
      const { spawn } = await import('child_process');
      return new Promise((resolve, reject) => {
        const child = spawn('agent-browser', ['--session-name', SESSION_NAME, 'fill', target, value], {
          env: getSpawnEnv(),
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (data) => { stdout += data; });
        child.stderr.on('data', (data) => { stderr += data; });
        child.on('close', (code) => {
          if (stderr && !stderr.includes('DEBUG')) {
            logger.warn(`stderr: ${stderr}`);
          }
          resolve({ success: true, ref: target, value, output: stdout });
        });
        child.on('error', reject);
      });
    } catch (error) {
      logger.error('browser_fill error:', error.message);
      throw error;
    }
  }
};

const browserClick = {
  name: 'browser_click_element',
  description: '使用 agent-browser 点击元素 (等同于 agent-browser click @ref)',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      ref: {
        type: 'string',
        description: '元素 ref (如 e1, @e1)'
      },
      newTab: {
        type: 'boolean',
        description: '是否在新标签页打开'
      }
    },
    required: ['ref']
  },

  handler: async (params) => {
    const { ref, newTab = false } = params;
    let target = ref || '';
    // 去除已有的 @，然后统一添加
    target = '@' + target.replace(/@/g, '');
    
    try {
      const { spawn } = await import('child_process');
      return new Promise((resolve, reject) => {
        const args = ['--session-name', SESSION_NAME, 'click', target];
        if (newTab) args.push('--new-tab');
        
        const child = spawn('agent-browser', args, {
          env: getSpawnEnv(),
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (data) => { stdout += data; });
        child.stderr.on('data', (data) => { stderr += data; });
        child.on('close', (code) => {
          if (stderr && !stderr.includes('DEBUG')) {
            logger.warn(`stderr: ${stderr}`);
          }
          resolve({ success: true, ref: target, output: stdout });
        });
        child.on('error', reject);
      });
    } catch (error) {
      logger.error('browser_click_element error:', error.message);
      throw error;
    }
  }
};

const browserSnapshot = {
  name: 'browser_snapshot_cmd',
  description: '使用 agent-browser 获取页面快照 (等同于 agent-browser snapshot)',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      options: {
        type: 'string',
        description: '额外选项 (如 -i 交互元素, -c 紧凑模式)'
      }
    }
  },

  handler: async (params) => {
    const options = params.options || '-i';
    
    try {
      const { spawn } = await import('child_process');
      return new Promise((resolve, reject) => {
        const args = ['--session-name', SESSION_NAME, 'snapshot', ...options.split(' ').filter(Boolean)];
        
        const child = spawn('agent-browser', args, {
          env: getSpawnEnv(),
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (data) => { stdout += data; });
        child.stderr.on('data', (data) => { stderr += data; });
        child.on('close', (code) => {
          if (stderr && !stderr.includes('DEBUG')) {
            logger.warn(`stderr: ${stderr}`);
          }
          resolve({ success: true, snapshot: stdout });
        });
        child.on('error', reject);
      });
    } catch (error) {
      logger.error('browser_snapshot_cmd error:', error.message);
      throw error;
    }
  }
};

const browserSelect = {
  name: 'browser_select',
  description: '使用 agent-browser 选择下拉框选项 (等同于 agent-browser select @ref value)',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      ref: {
        type: 'string',
        description: '元素 ref (如 e1)'
      },
      value: {
        type: 'string',
        description: '要选择的值'
      }
    },
    required: ['ref', 'value']
  },

  handler: async (params) => {
    const { ref, value } = params;
    let target = ref || '';
    target = '@' + target.replace(/@/g, '');
    
    try {
      const { spawn } = await import('child_process');
      return new Promise((resolve, reject) => {
        const child = spawn('agent-browser', ['--session-name', SESSION_NAME, 'select', target, value], {
          env: getSpawnEnv(),
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (data) => { stdout += data; });
        child.stderr.on('data', (data) => { stderr += data; });
        child.on('close', (code) => {
          if (stderr && !stderr.includes('DEBUG')) {
            logger.warn(`stderr: ${stderr}`);
          }
          resolve({ success: true, ref: target, value, output: stdout });
        });
        child.on('error', reject);
      });
    } catch (error) {
      logger.error('browser_select error:', error.message);
      throw error;
    }
  }
};

const browserCheck = {
  name: 'browser_check',
  description: '使用 agent-browser 勾选复选框 (等同于 agent-browser check @ref)',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      ref: {
        type: 'string',
        description: '元素 ref (如 e1)'
      }
    },
    required: ['ref']
  },

  handler: async (params) => {
    const { ref } = params;
    let target = ref || '';
    target = '@' + target.replace(/@/g, '');
    
    try {
      const { spawn } = await import('child_process');
      return new Promise((resolve, reject) => {
        const child = spawn('agent-browser', ['--session-name', SESSION_NAME, 'check', target], {
          env: getSpawnEnv(),
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (data) => { stdout += data; });
        child.stderr.on('data', (data) => { stderr += data; });
        child.on('close', (code) => {
          if (stderr && !stderr.includes('DEBUG')) {
            logger.warn(`stderr: ${stderr}`);
          }
          resolve({ success: true, ref: target, output: stdout });
        });
        child.on('error', reject);
      });
    } catch (error) {
      logger.error('browser_check error:', error.message);
      throw error;
    }
  }
};

const browserUncheck = {
  name: 'browser_uncheck',
  description: '使用 agent-browser 取消勾选复选框 (等同于 agent-browser uncheck @ref)',
  category: 'browser',

  parameters: {
    type: 'object',
    properties: {
      ref: {
        type: 'string',
        description: '元素 ref (如 e1)'
      }
    },
    required: ['ref']
  },

  handler: async (params) => {
    const { ref } = params;
    let target = ref || '';
    target = '@' + target.replace(/@/g, '');
    
    try {
      const { spawn } = await import('child_process');
      return new Promise((resolve, reject) => {
        const child = spawn('agent-browser', ['--session-name', SESSION_NAME, 'uncheck', target], {
          env: getSpawnEnv(),
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (data) => { stdout += data; });
        child.stderr.on('data', (data) => { stderr += data; });
        child.on('close', (code) => {
          if (stderr && !stderr.includes('DEBUG')) {
            logger.warn(`stderr: ${stderr}`);
          }
          resolve({ success: true, ref: target, output: stdout });
        });
        child.on('error', reject);
      });
    } catch (error) {
      logger.error('browser_uncheck error:', error.message);
      throw error;
    }
  }
};

export default {
  agentBrowserCommand,
  browserOpen,
  browserFill,
  browserClickElement: browserClick,
  browserSnapshotCmd: browserSnapshot,
  browserSelect,
  browserCheck,
  browserUncheck
};