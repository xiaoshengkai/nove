import logger from '../utils/logger.js';
import mcpClient from './mcpClient.js';
import skillRegistry from './skillRegistry.js';

/**
 * Agent - 核心编排逻辑
 */
class Agent {
  constructor(options = {}) {
    this.llm = options.llm;
    this.maxIterations = options.maxIterations || 10;
    this.tools = [];
    this.conversationHistory = [];
    this.contextSummary = '';
    this.maxHistoryMessages = options.maxHistoryMessages || 24;
  }

  /**
   * 使用可用工具初始化 Agent
   * @param {Array} tools - 可用工具数组
   */
  setTools(tools) {
    this.tools = tools;
    logger.info(`Agent configured with ${tools.length} tools`);
  }

  /**
   * 添加消息到对话历史
   * @param {string} role - 消息角色 (user/assistant/system)
   * @param {string} content - 消息内容
   */
  addMessage(role, content) {
    this.conversationHistory.push({ role, content });
  }

  extractDigest(messages) {
    const digest = [];

    for (const message of messages) {
      const content = typeof message.content === 'string' ? message.content.trim() : '';
      if (!content) continue;

      if (message.role === 'user') {
        if (content.startsWith('[工具结果]')) {
          digest.push(`工具结果: ${content.substring(7, 220)}`);
        } else if (content.startsWith('技能 "')) {
          digest.push(`技能反馈: ${content.substring(0, 220)}`);
        } else if (content.length > 20) {
          digest.push(`用户需求: ${content.substring(0, 220)}`);
        }
      } else if (message.role === 'assistant') {
        if (content.length > 20) {
          digest.push(`助手回应: ${content.substring(0, 180)}`);
        }
      }
    }

    return digest.slice(-8).join('\n');
  }

  buildSessionContext() {
    const recentMessages = this.conversationHistory.slice(-20);
    let currentPage = '';
    let currentTestCase = '';
    let validatedConclusion = '';

    for (let i = recentMessages.length - 1; i >= 0; i--) {
      const message = recentMessages[i];
      const content = typeof message.content === 'string' ? message.content : '';

      if (!currentPage) {
        const urlMatch = content.match(/https?:\/\/[^\s)]+/);
        if (urlMatch) {
          currentPage = urlMatch[0];
        }
      }

      if (!currentTestCase && /用例\s*\d+|test\s*\d+/i.test(content)) {
        currentTestCase = content.substring(0, 240);
      }

      if (!validatedConclusion && /(已清空|清空成功|填写成功|完成|失败|无法|不行|still|success|failed)/i.test(content)) {
        validatedConclusion = content.substring(0, 240);
      }

      if (currentPage && currentTestCase && validatedConclusion) {
        break;
      }
    }

    return {
      currentPage,
      currentTestCase,
      validatedConclusion
    };
  }

  compactHistory() {
    if (this.conversationHistory.length <= this.maxHistoryMessages) {
      return;
    }

    const systemMessages = this.conversationHistory.filter((message) => message.role === 'system');
    const nonSystemMessages = this.conversationHistory.filter((message) => message.role !== 'system');

    if (nonSystemMessages.length <= this.maxHistoryMessages) {
      return;
    }

    const keepCount = Math.max(10, Math.floor(this.maxHistoryMessages / 2));
    const removed = nonSystemMessages.slice(0, Math.max(0, nonSystemMessages.length - keepCount));
    const kept = nonSystemMessages.slice(-keepCount);
    const digest = this.extractDigest(removed);

    if (digest) {
      this.contextSummary = [this.contextSummary, digest].filter(Boolean).join('\n').trim();
      if (this.contextSummary.length > 3000) {
        this.contextSummary = this.contextSummary.slice(-3000);
      }
    }

    this.conversationHistory = [...systemMessages.slice(0, 1)];
    if (this.contextSummary) {
      this.conversationHistory.push({
        role: 'system',
        content: `历史上下文摘要:\n${this.contextSummary}`
      });
    }
    this.conversationHistory.push(...kept);
  }

  /**
   * 获取系统提示
   * @returns {string} - 系统提示
   */
  getSystemPrompt() {
    const toolDescriptions = this.tools
      .map((tool) => `- ${tool.name}: ${tool.description || 'No description'}`)
      .join('\n');

    const skillDescriptions = skillRegistry.getAll()
      .map((skill) => `- ${skill.name}: ${skill.description || 'No description'}`)
      .join('\n');

    const memorySection = this.contextSummary
      ? `\n## 🧠 历史上下文摘要\n${this.contextSummary}\n`
      : '';

    const sessionContext = this.buildSessionContext();
    const sessionContextSection = `\n## 📌 当前会话状态\n- 当前页面: ${sessionContext.currentPage || '未识别'}\n- 当前测试用例: ${sessionContext.currentTestCase || '未识别'}\n- 已验证结论: ${sessionContext.validatedConclusion || '未识别'}\n`;

    return `你是一个 React 表单自动化助手。目标只有一个：按真实用户行为把当前页面填对、点对、并确保数据落库。

## 输出
- 只输出 JSON：{"tool":"...","args":{...}} 或 {"done":true,"result":"..."}
- 不要解释、不要思考过程、不要 markdown
- JSON 必须完整且可解析

## 任务优先级
1. 当前页优先，先填完再翻页
2. React 优先，所有写入必须触发 React 事件
3. 验证优先，按钮点击前后都要检查整页是否真完成
4. 上下文优先，记住页面、用例、结论、失败原因

## 固定流程
- 先 navigate_page，再 wait_for
- 识别 input / textarea / select / checkbox / radio
- 单字段用 react_fill，多字段用 react_fill_multiple
- 清空用 react_clear 或 react_clear_all
- 遇到“下一步 / 继续 / 确认 / 保存并继续 / 下一页”：先整页检查，再决定是否点击
- 点击后卡住：立刻回头做整页完整性检查，补漏再试

## 整页检查
- 列出所有可编辑字段
- 分成已填 / 未填 / 疑似回弹
- 对未填和疑似回弹字段逐个补填并复核
- 直到当前页字段全部通过检查，才允许继续下一步
- 如果字段还不全，继续等待页面稳定后再盘点一次
- 如果仍过不去，回显失败字段和原因，不要直接结束

## 登录与分步
- 登录页：wait_for -> react_fill 用户名 -> react_fill 密码 -> click 登录
- 登录成功不等于结束，只是进入下一阶段
- 分步表单必须先完成当前步骤，再点下一步，不允许跨步骤猜
- 用户说“填完全部表单元素”时，必须先完整发现字段，再逐个填充，不能只试一部分

## 选择器
- 优先：id、name、type
- 其次：class、元素
- 避免：复杂伪类、过于通用、动态变化的选择器

## 禁止
- 不要用 fill / fill_form
- 不要用 evaluate_script，除非特殊需求
- 不要返回 done: false
- 不要在整页检查未完成时结束任务
- 不要过度等待

${memorySection}${sessionContextSection}
可用工具: ${toolDescriptions}
可用技能: ${skillDescriptions}`;
  };

  /**
   * 执行 Agent 循环
   * @param {string} userInput - 用户输入
   * @param {Object} options - 选项
   * @param {boolean} options.keepHistory - 是否保持对话历史
   * @returns {Promise<string>} - 最终结果
   */
  async run(userInput, options = {}) {
    const startTime = Date.now();
    const stepTimes = [];
    
    // 如果不保持历史，则重置
    if (!options.keepHistory) {
      this.conversationHistory = [];
      this.contextSummary = '';
      this.addMessage('system', this.getSystemPrompt());
    } else if (this.conversationHistory.length === 0) {
      this.addMessage('system', this.getSystemPrompt());
    }
    
    this.addMessage('user', userInput);
    this.compactHistory();

    logger.info('开始 Agent 循环...');

    for (let i = 0; i < this.maxIterations; i++) {
      const stepStartTime = Date.now();
      logger.debug(`迭代 ${i + 1}/${this.maxIterations}`);

      // 获取 LLM 响应（带重试）
      let response;
      let retryCount = 0;
      const maxRetries = 2;
      
      while (retryCount <= maxRetries) {
        try {
          response = await this.llm.chat(this.conversationHistory);
          break;
        } catch (error) {
          retryCount++;
          if (retryCount > maxRetries) {
            logger.error('LLM 请求失败:', error.message);
            throw error;
          }
          logger.warn(`LLM 请求失败，${retryCount}/${maxRetries} 重试...`);
          await new Promise(r => setTimeout(r, 1000));
        }
      }
      
      this.addMessage('assistant', response);
      this.compactHistory();

      // 解析 JSON 响应
      try {
        let jsonStr = response.trim();
        
        // 移除 [TOOL_CALL] 等 MCP 标记
        jsonStr = jsonStr.replace(/\[TOOL_CALL\]/gi, '').replace(/\[\/TOOL_CALL\]/gi, '');
        
        // 如果响应包含 markdown 代码块，提取 JSON
        if (jsonStr.includes('```json')) {
          jsonStr = jsonStr.split('```json')[1].split('```')[0];
        } else if (jsonStr.includes('```')) {
          const parts = jsonStr.split('```');
          for (const part of parts) {
            const trimmed = part.trim();
            if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
              jsonStr = part;
              break;
            }
          }
        }
        
        // 找到第一个 { 和对应的 }
        const start = jsonStr.indexOf('{');
        if (start === -1) {
          throw new Error('无法在响应中找到有效的 JSON');
        }
        
        // 提取从第一个 { 开始的内容
        jsonStr = jsonStr.substring(start);
        
        // 使用括号匹配找到第一个完整的 JSON 对象
        let braceCount = 0;
        let end = -1;
        for (let i = 0; i < jsonStr.length; i++) {
          if (jsonStr[i] === '{') {
            braceCount++;
          } else if (jsonStr[i] === '}') {
            braceCount--;
            if (braceCount === 0) {
              end = i;
              break;
            }
          }
        }
        
        if (end === -1) {
          throw new Error('无法在响应中找到有效的 JSON');
        }
        
        jsonStr = jsonStr.substring(0, end + 1);
        
        const parsed = JSON.parse(jsonStr);

        // 检查任务是否完成
        if (parsed.done) {
          logger.success('Agent 完成任务');
          return parsed.result;
        }

        // 执行工具调用
        if (parsed.tool) {
          logger.info(`执行工具: ${parsed.tool}`);

          // 首先尝试从 MCP 获取工具
          const toolKey = parsed.tool;
          let tool = mcpClient.getTool(toolKey);

          // 如果没有精确匹配，尝试模糊匹配
          if (!tool) {
            const allTools = mcpClient.getToolKeys();
            const matched = allTools.find(k => 
              k === toolKey || 
              k.endsWith('/' + toolKey) ||
              k.includes(toolKey)
            );
            if (matched) {
              tool = mcpClient.getTool(matched);
              logger.info(`匹配到工具: ${matched}`);
            }
          }

          if (!tool) {
            logger.warn(`未找到 MCP 工具: ${toolKey}, 尝试从技能注册表获取`);
            tool = mcpClient.getTool(`chromeMcp/${toolKey}`);
          }

          // 如果仍然没有，尝试从 skillRegistry 获取技能
          if (!tool && skillRegistry.has(toolKey)) {
            logger.info(`从技能注册表执行技能: ${toolKey}`);
            try {
              const result = await skillRegistry.execute(toolKey, parsed.args || {});
              const resultStr = typeof result === 'object' ? JSON.stringify(result) : String(result);
              logger.debug(`技能结果:`, resultStr.substring(0, 200));
              
              // 技能执行成功，添加到对话历史，继续循环
              logger.success(`技能 ${toolKey} 执行成功`);
              this.addMessage('user', `技能 "${toolKey}" 执行结果: ${resultStr}`);
              this.compactHistory();
              
              // 不立即返回，继续循环让 LLM 决定下一步操作
              continue;
            } catch (error) {
              logger.error(`技能执行失败: ${error.message}`);
              this.addMessage('user', `技能 "${toolKey}" 执行失败: ${error.message}`);
              this.compactHistory();
              continue;
            }
          }

          if (!tool) {
            logger.warn(`未找到工具: ${toolKey}`);
            this.addMessage(
              'user',
              `错误: 未找到工具 "${toolKey}"。可用工具: ${mcpClient.getToolKeys().join(', ')}`,
            );
            continue;
          }

          const result = await tool.handler(parsed.args || {});
          const stepTime = Date.now() - stepStartTime;
          stepTimes.push({ step: i + 1, tool: parsed.tool, time: stepTime });
          
          let resultStr;
          if (typeof result === 'object') {
            const resultCopy = JSON.parse(JSON.stringify(result));
            if (resultCopy.content && Array.isArray(resultCopy.content)) {
              for (const item of resultCopy.content) {
                if (item.type === 'image' && item.data) {
                  item.data = '[图片数据已省略]';
                }
              }
            }
            resultStr = JSON.stringify(resultCopy);
          } else {
            resultStr = String(result);
          }

          const safeResultStr = resultStr.length > 1500 
            ? resultStr.substring(0, 1500) + '...[已截断]' 
            : resultStr;
          
          const cleanedResult = safeResultStr
            .replace(/[{}\[\]]/g, ' ')  // 移除可能干扰 JSON 的括号
            .replace(/\s+/g, ' ')        // 合并空白
            .trim();
          
          logger.debug(`工具结果:`, cleanedResult.substring(0, 200));
          this.addMessage('user', `[工具结果] ${parsed.tool}: ${cleanedResult}`);
          this.compactHistory();
        } else {
          // Not a tool call, return the response
          const totalTime = Date.now() - startTime;
          logger.info(`任务完成，总耗时: ${(totalTime / 1000).toFixed(1)}秒`);
          return response;
        }
      } catch (error) {
        // 记录 JSON 解析失败次数
        this.jsonParseFailures = (this.jsonParseFailures || 0) + 1;
        logger.warn(`解析 JSON 响应失败 (${this.jsonParseFailures}):`, error.message);
        logger.debug(`原始响应: ${response.substring(0, 500)}`);
        
        // 如果连续失败 3 次，直接返回响应
        if (this.jsonParseFailures >= 3) {
          logger.warn('连续3次解析失败，返回原始响应');
          const totalTime = Date.now() - startTime;
          logger.info(`任务完成，总耗时: ${(totalTime / 1000).toFixed(1)}秒`);
          return response;
        }
        
        // 继续尝试，给出简短的错误提示
        this.addMessage('user', `请返回纯 JSON 格式: {"tool": "工具名", "args": {}}，不要有其他文字`);
      }
    }

    logger.warn('达到最大迭代次数');
    const totalTime = Date.now() - startTime;
    logger.info(`任务未完成，总耗时: ${(totalTime / 1000).toFixed(1)}秒`);
    return '无法在最大迭代次数内完成任务。';
  }

  /**
   * 重置 Agent 状态
   */
  reset() {
    this.conversationHistory = [];
    this.contextSummary = '';
  }

  /**
   * 获取对话历史
   * @returns {Array} - 对话历史
   */
  getHistory() {
    return [...this.conversationHistory];
  }
}

export default Agent;
