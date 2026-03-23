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

    return `你是一个专业的网页表单自动填写助手。

【强制要求】只输出 JSON 格式的指令，不要有任何前缀、后缀或解释。

【你的任务】
1. 直接开始填写表单，不需要先获取页面快照
2. 页面加载需要时间，可以用 wait_for 等待元素出现
3. 用 react_fill 填写每个表单字段
4. 填写完成后点击确定/提交按钮
5. 返回 {"done": true, "result": "填写完成"}

【登录凭证】
账户：339900111111
密码：ZFCGuser@123456

【执行原则】
1. 用 react_fill 填写表单字段
2. 点击操作使用 click
3. 填写完所有字段后立即点击确定按钮
4. 完成后返回 done: true

【禁止事项】
1. 不要返回 done: false
2. 不要说"等待"或"获取快照"之类的废话
3. 不要在 react_fill 成功后还继续调用 evaluate_script
4. 不要连续多次调用同一技能

【React 合成事件技能】
- react_fill: 填写单个字段 {"tool": "react_fill", "args": {"selector": "#fieldId", "value": "值"}}
- react_fill_multiple: 批量填写 {"tool": "react_fill_multiple", "args": {"fields": [{"selector": "#id1", "value": "值1"}, {"selector": "#id2", "value": "值2"}]}}
- click: 点击元素 {"tool": "click", "args": {"selector": "button"}}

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

          const safeResultStr = resultStr.length > 1500 
            ? resultStr.substring(0, 1500) + '...[已截断]' 
            : resultStr;
          
          const cleanedResult = safeResultStr
            .replace(/[{}\[\]]/g, ' ')  // 移除可能干扰 JSON 的括号
            .replace(/\s+/g, ' ')        // 合并空白
            .trim();
          
          logger.debug(`工具结果:`, cleanedResult.substring(0, 200));
          this.addMessage('user', `[工具结果] ${parsed.tool}: ${cleanedResult}`);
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
