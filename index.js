#!/usr/bin/env node

import { Command } from 'commander';
import inquirer from 'inquirer';
import dotenv from 'dotenv';
import fs from 'fs/promises';
import path from 'path';

import logger from './src/utils/logger.js';
import LLMClient from './src/llm/llmClient.js';
import Agent from './src/core/agent.js';
import mcpClient from './src/core/mcpClient.js';
import skillRegistry from './src/core/skillRegistry.js';
import configData from './config/mcp-servers.js';

// Load environment variables
dotenv.config();

// Import skills
import chromeSkills from './src/skills/chromeFiller.js';
import readmeSkills from './src/skills/readmeGenerator.js';
import agentBrowserSkills from './src/skills/agentBrowser.js';
import agentBrowserCmdSkills from './src/skills/agentBrowserCmd.js';

// Register JS skills (使用 agent-browser 替代 chrome-devtools-mcp)
skillRegistry.registerMany([
  readmeSkills.readmeGenerator,
  readmeSkills.updateReadme,
  // Agent-browser 核心技能
  agentBrowserSkills.browserNavigate,
  agentBrowserSkills.browserSnapshot,
  agentBrowserSkills.browserClick,
  agentBrowserSkills.browserScreenshot,
  agentBrowserSkills.browserWait,
  // React 表单处理技能 (基于 agent-browser eval)
  agentBrowserSkills.reactFill,
  agentBrowserSkills.reactClear,
  agentBrowserSkills.reactFillMultiple,
  agentBrowserSkills.reactClearAll,
  agentBrowserSkills.reactSelect,
  agentBrowserSkills.reactCheck,
  agentBrowserSkills.reactUncheck,
  // Agent-browser 命令技能 (直接调用 CLI)
  agentBrowserCmdSkills.agentBrowserCommand,
  agentBrowserCmdSkills.browserOpen,
  agentBrowserCmdSkills.browserFill,
  agentBrowserCmdSkills.browserClickElement,
  agentBrowserCmdSkills.browserSnapshotCmd,
  agentBrowserCmdSkills.browserSelect,
  agentBrowserCmdSkills.browserCheck,
  agentBrowserCmdSkills.browserUncheck,
]);

// Load skills from markdown files
const skillsConfigPath = path.join(process.cwd(), 'config/skills');
try {
  await fs.access(skillsConfigPath);
  await skillRegistry.loadFromDirectory(skillsConfigPath);
} catch {
  // config/skills directory doesn't exist, skip
}

const program = new Command();

program
  .name('nova')
  .description('Nova - 全新一代 AI-Agent 智能工具，代表全新的造数方式')
  .version('1.0.0')
  .option('-v, --verbose', 'Enable verbose logging')
  .option('--no-mcp', 'Skip MCP server initialization')
  .option('-k, --keep-open', 'Keep browser open after command (for reusing session)');

/**
 * Initialize the agent system
 */
async function initialize(options) {
  if (options.verbose) {
    logger.setVerbose(true);
  }

  logger.info('正在初始化 Nova CLI...');

  const provider = process.env.LLM_PROVIDER || 'minimax';
  const fallbackProvider = process.env.LLM_FALLBACK_PROVIDER || 'glm';

  const providerMap = {
    minimax: {
      apiKey: process.env.MINIMAX_API_KEY,
      baseURL: process.env.MINIMAX_BASE_URL,
      model: process.env.MINIMAX_MODEL,
      provider: 'minimax'
    },
    claude: {
      apiKey: process.env.CLAUDE_API_KEY,
      baseURL: process.env.CLAUDE_BASE_URL,
      model: process.env.CLAUDE_MODEL,
      provider: 'openai'
    },
    glm: {
      apiKey: process.env.GLM_API_KEY,
      baseURL: process.env.GLM_BASE_URL,
      model: process.env.GLM_MODEL,
      provider: 'openai-compatible'
    },
    deepseek: {
      apiKey: process.env.DEEPSEEK_API_KEY,
      baseURL: process.env.DEEPSEEK_BASE_URL,
      model: process.env.DEEPSEEK_MODEL,
      provider: 'openai'
    },
    'deepseek-reasoner': {
      apiKey: process.env.DEEPSEEK_REASONER_API_KEY,
      baseURL: process.env.DEEPSEEK_REASONER_BASE_URL,
      model: process.env.DEEPSEEK_REASONER_MODEL,
      provider: 'openai'
    },
    gpt54: {
      apiKey: process.env.GPT54_API_KEY,
      baseURL: process.env.GPT54_BASE_URL,
      model: process.env.GPT54_MODEL,
      provider: process.env.GPT54_PROVIDER || 'openai-compatible'
    },
    'gemini-flash-lite': {
      apiKey: process.env.GEMINI_FLASH_LITE_API_KEY,
      baseURL: process.env.GEMINI_FLASH_LITE_BASE_URL,
      model: process.env.GEMINI_FLASH_LITE_MODEL,
      provider: process.env.GEMINI_FLASH_LITE_PROVIDER || 'openai-compatible'
    },
    'gemini-pro': {
      apiKey: process.env.GEMINI_PRO_API_KEY,
      baseURL: process.env.GEMINI_PRO_BASE_URL,
      model: process.env.GEMINI_PRO_MODEL,
      provider: process.env.GEMINI_PRO_PROVIDER || 'openai-compatible'
    }
  };

  const fallbackMap = {
    minimax: {
      apiKey: process.env.MINIMAX_API_KEY,
      baseURL: process.env.MINIMAX_BASE_URL,
      model: process.env.MINIMAX_MODEL,
      provider: 'minimax'
    },
    claude: {
      apiKey: process.env.CLAUDE_API_KEY,
      baseURL: process.env.CLAUDE_BASE_URL,
      model: process.env.CLAUDE_MODEL,
      provider: 'openai'
    },
    glm: {
      apiKey: process.env.GLM_API_KEY,
      baseURL: process.env.GLM_BASE_URL,
      model: process.env.GLM_MODEL,
      provider: 'openai-compatible'
    },
    deepseek: {
      apiKey: process.env.DEEPSEEK_API_KEY,
      baseURL: process.env.DEEPSEEK_BASE_URL,
      model: process.env.DEEPSEEK_MODEL,
      provider: 'openai'
    },
    'deepseek-reasoner': {
      apiKey: process.env.DEEPSEEK_REASONER_API_KEY,
      baseURL: process.env.DEEPSEEK_REASONER_BASE_URL,
      model: process.env.DEEPSEEK_REASONER_MODEL,
      provider: 'openai'
    },
    gpt54: {
      apiKey: process.env.GPT54_API_KEY,
      baseURL: process.env.GPT54_BASE_URL,
      model: process.env.GPT54_MODEL,
      provider: process.env.GPT54_PROVIDER || 'openai-compatible'
    },
    'gemini-flash-lite': {
      apiKey: process.env.GEMINI_FLASH_LITE_API_KEY,
      baseURL: process.env.GEMINI_FLASH_LITE_BASE_URL,
      model: process.env.GEMINI_FLASH_LITE_MODEL,
      provider: process.env.GEMINI_FLASH_LITE_PROVIDER || 'openai-compatible'
    },
    'gemini-pro': {
      apiKey: process.env.GEMINI_PRO_API_KEY,
      baseURL: process.env.GEMINI_PRO_BASE_URL,
      model: process.env.GEMINI_PRO_MODEL,
      provider: process.env.GEMINI_PRO_PROVIDER || 'openai-compatible'
    }
  };

  // 主模型
  const llm = new LLMClient(providerMap[provider] || providerMap.minimax);

  // 备用模型（可选）
  let llmBackup = null;
  if (fallbackProvider && fallbackProvider !== provider) {
    llmBackup = new LLMClient(fallbackMap[fallbackProvider]);

    // 包装 chat 实现 fallback
    const originalChat = llm.chat.bind(llm);
    llm.chat = async (messages, opts = {}) => {
      try {
        return await originalChat(messages, opts);
      } catch (error) {
        logger.warn(`主模型失败，切换到备用模型: ${error.message}`);
        return llmBackup.chat(messages, opts);
      }
    };
  }

  if (options.mcp !== false) {
    try {
      const { mcpServers } = configData;
      if (mcpServers && mcpServers.length > 0) {
        await mcpClient.initializeServers(mcpServers);
      }
    } catch (error) {
      logger.warn('Could not load MCP config, continuing without MCP:', error.message);
    }
  }

  skillRegistry.registerMany([
    readmeSkills.readmeGenerator,
    readmeSkills.updateReadme,
    agentBrowserSkills.browserNavigate,
    agentBrowserSkills.browserSnapshot,
    agentBrowserSkills.browserClick,
    agentBrowserSkills.browserScreenshot,
    agentBrowserSkills.browserWait,
    agentBrowserSkills.reactFill,
    agentBrowserSkills.reactClear,
    agentBrowserSkills.reactFillMultiple,
    agentBrowserSkills.reactClearAll,
  ]);

  return { llm };
}

/**
 * Single command mode
 */
async function runCommand(agent, command) {
  let taskContent = command;
  
  if (command.startsWith('@')) {
    const filePath = command.substring(1);
    try {
      taskContent = await fs.readFile(filePath, 'utf-8');
      logger.info(`从文件读取任务: ${filePath}`);
    } catch (error) {
      logger.error(`读取文件失败: ${error.message}`);
      return;
    }
  }
  
  logger.info('正在运行任务:', taskContent.substring(0, 50) + '...');
  
  const startTime = Date.now();
  const result = await agent.run(taskContent);
  const totalTime = Date.now() - startTime;
  
  console.log('\n✅ 结果:', result);
  console.log(`\n⏱️  总耗时: ${ (totalTime / 1000).toFixed(1) }秒\n`);
}

/**
 * Interactive mode
 */
async function runInteractive(agent) {
  console.log('\n🐱 Nova - 交互模式');
  console.log('输入 "exit" 或 "quit" 退出');
  console.log('💡 多行输入：用空行结束\n');

  let isFirstInput = true;

  while (true) {
    let buffer = [];
    let firstLine = true;
    
    while (true) {
      const { line } = await inquirer.prompt([
        {
          type: 'input',
          name: 'line',
          prefix: firstLine ? '🐱 > ' : '🐾 | ',
          message: firstLine ? '请输入任务:' : '继续输入:'
        }
      ]);
      
      if (line === '' && buffer.length > 0) {
        break;
      }
      
      if (line.toLowerCase() === 'exit' || line.toLowerCase() === 'quit') {
        console.log('\n👋 再见！');
        process.exit(0);
      }
      
      if (line === '' && buffer.length === 0) {
        continue;
      }
      
      buffer.push(line);
      firstLine = false;
    }
    
    const input = buffer.join('\n');
    
    console.log('\n✨ 正在处理...\n');
    
    const startTime = Date.now();
    const result = await agent.run(input, { keepHistory: !isFirstInput });
    const totalTime = Date.now() - startTime;
    isFirstInput = false;
    
    console.log('\n✅ 完成!', `(${ (totalTime / 1000).toFixed(1) }秒)\n`);
    console.log(result, '\n');
  }
}

// Main command
program
  .command('run')
  .description('运行单个任务')
  .argument('<task>', '任务描述')
  .option('-k, --keep-open', 'Keep browser open after command')
  .action(async (task, cmdOptions) => {
    const globalOpts = program.opts();
    const keepOpen = cmdOptions.keepOpen || globalOpts.keepOpen;
    
    try {
      const { llm } = await initialize(globalOpts);
      const agent = new Agent({ llm, maxIterations: 50 });
      
      const tools = mcpClient.getAllTools();
      agent.setTools(tools);

      await runCommand(agent, task);
      
      if (keepOpen) {
        logger.info('浏览器保持开启状态，输入 Ctrl+C 退出...');
        process.stdin.resume();
      } else {
        await mcpClient.disconnectAll();
        process.exit(0);
      }
    } catch (error) {
      logger.error('Error:', error.message);
      await mcpClient.disconnectAll();
      process.exit(1);
    }
  });

// Interactive mode
program
  .command('interactive')
  .alias('i')
  .description('启动交互模式')
  .action(async () => {
    try {
      const { llm } = await initialize(program.opts());
      const agent = new Agent({ llm, maxIterations: 50 });
      
      const tools = mcpClient.getAllTools();
      agent.setTools(tools);

      await runInteractive(agent);
      
      await mcpClient.disconnectAll();
      process.exit(0);
    } catch (error) {
      logger.error('Error:', error.message);
      await mcpClient.disconnectAll();
      process.exit(1);
    }
  });

/**
 * List available tools
 */
async function listTools() {
  const tools = mcpClient.getAllTools();
  const skills = skillRegistry.getAll();

  console.log('\n📦 可用的 MCP 工具:\n');
  if (tools.length === 0) {
    console.log('  (无可用 MCP 工具)');
  } else {
    for (const tool of tools) {
      console.log(`  - ${tool.name}: ${tool.description || 'No description'}`);
    }
  }

  console.log('\n🎯 可用技能:\n');
  for (const skill of skills) {
    console.log(`  - ${skill.name} [${skill.category}]: ${skill.description}`);
  }
  console.log();
}

// List tools
program
  .command('tools')
  .description('列出可用工具和技能')
  .action(async () => {
    try {
      await initialize(program.opts());
      await listTools();
      
      await mcpClient.disconnectAll();
      process.exit(0);
    } catch (error) {
      logger.error('Error:', error.message);
      await mcpClient.disconnectAll();
      process.exit(1);
    }
  });

// Browser mode
program
  .command('browser')
  .alias('b')
  .description('浏览器自动化模式')
  .action(async () => {
    try {
      const { llm } = await initialize(program.opts());
      const agent = new Agent({ llm, maxIterations: 50 });
      
      const tools = mcpClient.getAllTools();
      agent.setTools(tools);

      console.log('\n🌐 Nova 浏览器自动化模式');
      console.log('浏览器保持开启状态，可以连续执行多个操作');
      console.log('输入 "exit" 或 "quit" 退出\n');

      await runInteractive(agent);
      
      await mcpClient.disconnectAll();
      process.exit(0);
    } catch (error) {
      logger.error('Error:', error.message);
      await mcpClient.disconnectAll();
      process.exit(1);
    }
  });

// Parse arguments
program.parse();
