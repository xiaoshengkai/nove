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

    return `你是一个网页自动化 API 接口。

【强制要求】直接输出 JSON，不要有任何前缀、后缀或解释。

输入->输出格式:
用户: 你好
输出: {"action": "respond", "message": "你好"}

用户: 访问百度
输出: {"tool": "navigate", "args": {"url": "https://www.baidu.com"}}

用户: 填写 #name 为张三
输出: {"tool": "react_fill", "args": {"selector": "#name", "value": "张三"}}

用户: 完成
输出: {"done": true, "result": "ok"}

只输出 JSON！

可用工具: ${toolDescriptions}
可用技能: ${skillDescriptions}

规则:
1. 账户 339900111111 密码 ZFCGuser@123456
2. 用 react_fill/react_clear 触发合成事件
3. 完成后点击确定`;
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
      this.addMessage('system', this.getSystemPrompt());
    }
    
    this.addMessage('user', userInput);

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

      // 解析 JSON 响应
      try {
        let jsonStr = response.trim();
        
        // 如果响应包含 markdown 代码块，提取 JSON
        if (jsonStr.includes('```json')) {
          jsonStr = jsonStr.split('```json')[1].split('```')[0];
        } else if (jsonStr.includes('```')) {
          jsonStr = jsonStr.split('```')[1].split('```')[0];
        }
        
        // 找到第一个 { 和最后一个 }
        const start = jsonStr.indexOf('{');
        const end = jsonStr.lastIndexOf('}');
        
        if (start !== -1 && end !== -1 && end > start) {
          jsonStr = jsonStr.substring(start, end + 1);
        }
        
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
              
              // 不立即返回，继续循环让 LLM 决定下一步操作
              continue;
            } catch (error) {
              logger.error(`技能执行失败: ${error.message}`);
              this.addMessage('user', `技能 "${toolKey}" 执行失败: ${error.message}`);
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

          logger.debug(`工具结果:`, resultStr.substring(0, 200));
          this.addMessage('user', `工具 "${parsed.tool}" 结果: ${resultStr}`);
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
        
        // 如果连续失败 3 次，直接返回响应
        if (this.jsonParseFailures >= 3) {
          logger.warn('连续3次解析失败，返回原始响应');
          const totalTime = Date.now() - startTime;
          logger.info(`任务完成，总耗时: ${(totalTime / 1000).toFixed(1)}秒`);
          return response;
        }
        
        // 继续尝试，给出简短的错误提示
        this.addMessage('user', `请返回 JSON 格式: {"tool": "工具名", "args": {}}`);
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
