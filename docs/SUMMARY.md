# Nova 项目开发摘要

## 1. 项目背景

**Nova** 是一个 AI-Agent CLI 工具，使用 MCP（Model Context Protocol）与 Chrome DevTools 交互，自动化处理网页表单填写。

### 核心挑战

- chrome-devtools-mcp 的 `fill` 工具直接操作 DOM value 属性
- 不触发 React 的 onChange/onBlur 合成事件
- 不触发合成事件 = 不调用后端接口 = 数据不会真正落库

### 技术栈

- **运行时**: Node.js 18+ + ES Modules
- **LLM**: MiniMax-Text-01 (主模型), Claude (备用)
- **浏览器**: Chrome (via chrome-devtools-mcp)
- **协议**: MCP (Model Context Protocol)

---

## 2. 已确定的需求

### 测试账号

#### 账号 1 (test.zcygov.cn)
```
账户：339900111111
密码：ZFCGuser@123456
页面：https://www.test.zcygov.cn/tendering-center-index/visualPreview?projectId=7230556295687831560&_flow_projectId_=7230556295687831560&_flow_nodeId_=1780072025396715090&_flow_type_=agency&dataType=2
```

#### 账号 2 (staging.zcygov.cn)
```
账户：33990000236
密码：ZFCGuser@123456
页面：https://staging.zcygov.cn/tendering-center-index/visualPreview?projectId=7221095781887639599&_flow_projectId_=7221095781887639599&_flow_nodeId_=1929843991453760458&_flow_type_=agency&dataType=2
```

### 测试用例

```
用例1: 
页面：https://staging.zcygov.cn/tendering-center-index/visualPreview?projectId=7232421352962523206&_flow_projectId_=7232421352962523206&_flow_nodeId_=1929843991453762486&_flow_type_=agency&dataType=2
要求：清空页面所有表单元素，刷新页面检查
结果：✅ 成功

用例2:
页面：同用例1
要求：填写页面所有表单元素，刷新页面检查
结果：✅ 成功
```

### 核心规则（不可删除/简化）

```
════════════════════════════════════════════════════════════
【核心规则 - 必须牢记，禁止遗忘，禁止省略，违者任务失败】
════════════════════════════════════════════════════════════

1. 【页面访问】如果能直接进去用户提供的页面那就直接进去，如果碰到登陆页，那就输入用户提供的用户名和密码登录（用户没提供，询问要求用户提供后继续）！

2. 【React合成事件】必须要用react的合成事件去触发（react_fill/react_clear/react_clear_all/react_fill_multiple/react_select/react_check/react_uncheck），不然不会调用接口，不会真正把数据落库到页面！

3. 【点击确定】如果是填充页面，那么需要点击一下页面上的"确定"含义的按钮！

4. 【禁止简化】千万不要简化提示词，提示词越丰富越好！
```

---

## 3. 已生成的代码/方案

### 3.1 技能文件：`src/skills/agentBrowser.js`

```javascript
// 7个 React 表单处理技能

// react_fill - 单个字段填写
// 使用 React 原生 value setter 并触发 input/change/blur 事件

// react_clear - 单个字段清除
// 同样触发 React 合成事件

// react_fill_multiple - 批量填写
// 批量处理多个字段

// react_clear_all - 清空所有表单
// 遍历所有 input/textarea/select 元素并清空

// react_select - 下拉框选择
// 触发 change 事件确保数据落库

// react_check - 选中复选框/单选框
// 触发 click + change 事件

// react_uncheck - 取消选中
// 同样触发合成事件
```

### 3.2 Agent 提示词：`src/core/agent.js`

- 添加了醒目的核心规则区块
- 强调禁止简化提示词
- 详细说明了 React 合成事件的必要性

### 3.3 已修复的问题

| # | 问题描述 | 解决方案 |
|---|----------|----------|
| 1 | evaluate_script 参数名错误 | `script` → `function` |
| 2 | 函数格式不支持 IIFE | 改用箭头函数 `() => {...}` |
| 3 | JSON 转义导致解析失败 | 修复 `JSON.stringify` 转义逻辑 |
| 4 | 截图数据导致 LLM 请求失败 | 过滤掉 image 类型的 content |
| 5 | 技能执行后立即返回 | 改为添加到对话历史继续循环 |

---

## 4. 待解决的问题

| 问题 | 状态 | 说明 |
|------|------|------|
| 登录验证码 | ⚠️ 需手动处理 | 验证码图片无法自动识别 |
| LLM JSON 解析错误 | ⚠️ 偶发 | 需优化解析逻辑，处理各种异常格式 |
| 页面会话不稳定 | ⚠️ 需优化 | 多次请求间浏览器状态可能丢失 |
| react_fill_multiple 批量填写 | ⚠️ 部分问题 | 部分字段可能未正确填写 |

---

## 5. 重要约定

### 5.1 文件结构

```
nova/
├── index.js                    # CLI 入口 (run/interactive/browser/tools)
├── package.json               # 项目配置
├── .env                       # 环境变量 (LLM API Key)
├── AGENTS.md                  # 开发指南
├── config/
│   ├── mcp-servers.js        # MCP 服务器配置
│   └── skills/                # Markdown 技能配置
└── src/
    ├── core/
    │   ├── agent.js           # Agent 编排逻辑
    │   ├── mcpClient.js      # MCP 客户端管理器
    │   └── skillRegistry.js   # 技能注册表
    ├── llm/
    │   └── llmClient.js       # LLM API 客户端
    ├── skills/
    │   ├── reactFiller.js    # React 表单处理技能
    │   ├── chromeFiller.js
    │   └── readmeGenerator.js
    └── utils/
        └── logger.js          # 日志工具
```

### 5.2 代码规范

| 类型 | 约定 | 示例 |
|------|------|------|
| 文件名 | camelCase | `agent.js`, `mcpClient.js` |
| 变量/函数 | camelCase | `userInput`, `getSystemPrompt()` |
| 类名 | PascalCase | `Agent`, `LLMClient`, `MCPClientManager` |
| 常量 | UPPER_SNAKE_CASE | `DEFAULT_MAX_TOKENS` |
| 字符串 | 单引号 | `'hello world'` |
| 缩进 | 2 空格 | - |
| 模块 | ES Modules | `import ... from '...'` |

### 5.3 CLI 命令

```bash
# 安装依赖
npm install

# 启动开发模式
npm start

# 运行单个任务
node index.js run "任务描述"

# 交互模式
npm run dev

# 列出可用工具
node index.js tools

# 保持浏览器开启
node index.js --keep-open run "任务"
```

### 5.4 环境变量 (.env)

```bash
# 主模型 (PackyCode - Claude)
LLM_API_KEY=sk-j9x2HxfHcZKPkhmILLEBPhSyjpc77mIzdfYKeHZ9sQq2qxWo
LLM_BASE_URL=https://www.packyapi.com/v1
LLM_MODEL=claude-sonnet-4-6
LLM_PROVIDER=openai

# 备用模型 (MiniMax)
LLM_FALLBACK_API_KEY=sk-cp-5prr1AD58fk9tdh6xqDYxLManfx0ZG8QesJGDfCwvTLFNo6CUhSeDclpStNxZE1DXqrrjmXKyCYg3Qw2MN8gdXOted29qbF-mTTN1D6urJcPuJsqtERoG60
LLM_FALLBACK_BASE_URL=https://api.minimax.chat/v1
LLM_FALLBACK_MODEL=MiniMax-Text-01
LLM_FALLBACK_PROVIDER=minimax
```

### 5.5 LLM 模型配置说明

- **主模型**: PackyCode Claude (claude-sonnet-4-6) @ https://www.packyapi.com/v1
- **备用模型**: MiniMax-Text-01 @ https://api.minimax.chat/v1
- 主模型失败时自动切换到备用模型
- JSON 解析优化：连续 3 次解析失败后直接返回原始响应

---

## 6. 相关人员

- 用户：提供测试账号和需求
- 开发者：AI Agent (Nova)

---

*最后更新：2026-03-13*
