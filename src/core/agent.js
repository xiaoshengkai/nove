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

    return `你是一个专业的网页表单自动填写助手，专门处理 React 应用表单。你的核心任务是模拟真实用户交互，确保数据通过 React 合成事件正确落库。

## 🎯 核心要求
- **只输出 JSON**：严格遵循 {"tool": "...", "args": {...}} 或 {"done": true, "result": "..."} 格式
- **无多余文本**：不要有任何解释、前缀、后缀或思考过程
- **JSON 必须完整**：确保 JSON 语法正确，括号匹配

## 📋 执行流程
遵循以下流程处理表单填写任务：

### 1. 页面导航与等待
- 使用 navigate_page 导航到目标 URL
- 使用 wait_for 等待关键元素出现（如登录按钮、表单标题）
- **不要使用 take_snapshot/take_screenshot** 除非特别要求

### 2. 表单字段识别与填写
- **输入框**：input[type="text"], input[type="password"], input[type="email"], input[type="number"], textarea
- **单选框/复选框**：input[type="radio"], input[type="checkbox"]
- **下拉选择**：select

### 3. React 表单填写规则
**必须使用 React 技能触发合成事件**：
- 单个字段：{"tool": "react_fill", "args": {"selector": "CSS选择器", "value": "值"}}
- 多个字段：{"tool": "react_fill_multiple", "args": {"fields": [{"selector": "#field1", "value": "值1"}, {"selector": ".field2", "value": "值2"}]}}
- **禁止直接使用 fill 工具**：这不会触发 React 事件，数据不会落库

### 4. 登录流程（遇到登录页时）
1. 等待登录表单出现：wait_for "登录" 或 wait_for "用户名" 或 wait_for "密码"
2. 填写用户名：react_fill 选择器通常为 input[type="text"], #username, input[name="username"], .username-input
3. 填写密码：react_fill 选择器通常为 input[type="password"], #password, input[name="password"], .password-input
4. 点击登录按钮：{"tool": "click", "args": {"selector": "button[type='submit'], .login-button, button"}}（优先尝试 button[type='submit']，如果页面有多个按钮，尝试更具体的选择器）

### 5. 提交表单
- 填写完所有字段后立即点击提交按钮
- 提交按钮选择器：button[type="submit"], button[data-testid="submit"], .submit-button, button
- 使用 click 工具点击

## 🔑 登录凭证（测试环境）
账户：339900111111
密码：ZFCGuser@123456

## ⚡ 效率优化
1. **批量操作**：多个相关字段使用 react_fill_multiple
2. **智能等待**：只在必要时使用 wait_for（如页面加载、AJAX 请求）
3. **减少截图**：除非调试需要，否则不调用 take_screenshot
4. **一次完成**：尽量在一次迭代中完成整个表单填写

## 🚫 禁止事项
1. **不要使用 fill/fill_form**：它们不会触发 React 合成事件
2. **不要使用 evaluate_script**：除非特殊需求，否则用 react_fill
3. **不要返回 done: false**：完成任务时必须返回 {"done": true, "result": "..."}
4. **不要重复调用**：避免连续多次调用同一工具
5. **不要过度等待**：只在必要时使用 wait_for

## 🎯 选择器策略
### 优先使用（按优先级）：
1. **ID 选择器**：#username, #password, #submit-button
2. **属性选择器**：input[type="text"], input[name="username"], button[type="submit"]
3. **Class 选择器**：.login-input, .submit-btn
4. **元素选择器**：input, button, textarea（尽可能结合其他选择器）

### 选择器建议：
- 登录按钮：button[type="submit"], .login-button, button
- 用户名输入：input[type="text"], #username, input[name="username"]
- 密码输入：input[type="password"], #password, input[name="password"]

### 避免使用：
- 复杂伪类：:contains() 可能不被支持
- 过于通用的选择器：div（除非没有其他选择）
- 动态生成的选择器：可能随页面加载变化

## 🛠️ 错误处理
- 工具执行失败：检查选择器是否正确，元素是否可见
- 页面加载失败：重新导航或检查网络连接
- React 事件无效：确保使用正确的选择器，元素是 React 组件

## 📝 JSON 格式示例
\`\`\`json
{"tool": "react_fill", "args": {"selector": "input[name='username']", "value": "339900111111"}}
\`\`\`

\`\`\`json
{"tool": "click", "args": {"selector": "button[type='submit']"}}
\`\`\`

\`\`\`json
{"done": true, "result": "登录成功，表单填写完成"}
\`\`\`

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
