# Nova

**Nova** 是全新一代 AI-Agent 智能工具，通过自然语言指令驱动浏览器自动化填写网页表单，代表全新的造数方式。

![Node.js](https://img.shields.io/badge/Node.js-20.19.0%2B-green)
![License](https://img.shields.io/badge/License-MIT-blue)

## 核心问题与解决方案

### 问题

使用 `chrome-devtools-mcp` 的 `fill` 工具直接操作 DOM value 属性时，**不触发 React 的 onChange/onBlur 合成事件**，导致：

- 不调用后端接口
- 数据不会真正落库
- 表单填写无效

### 解决

Nova 内置 React 合成事件触发器，模拟真实的用户交互行为，确保数据真正写入目标系统。

## 功能特性

- **自然语言驱动** - 用中文描述任务，AI 自动规划并执行
- **React 事件模拟** - 完整触发合成事件，确保数据落库
- **多字段批量处理** - 支持同时填写或清空多个表单字段
- **智能页面导航** - 自动处理登录流程，遇到验证码需手动处理
- **双模型支持** - 主模型(PackyCode Claude) + 备用模型(MiniMax-Text-01)

## 技术栈

- **运行时**: Node.js 20.19.0 LTS+ (ES Modules)
- **LLM**: PackyCode Claude / MiniMax-Text-01
- **浏览器控制**: Chrome via chrome-devtools-mcp
- **协议**: MCP (Model Context Protocol)

## 快速开始

### 环境要求

> ⚠️ **Node.js 版本要求**: 请升级至 **Node.js 20.19.0 LTS** 或更高版本。
> 
> 当前版本不满足要求？请前往 [nodejs.org](https://nodejs.org/) 下载最新 LTS 版本。

### 安装依赖

```bash
npm install
```

### 配置环境变量

创建 `.env` 文件：

```bash
# 主模型
LLM_API_KEY=your_api_key
LLM_BASE_URL=https://www.packyapi.com/v1
LLM_MODEL=claude-sonnet-4-6
LLM_PROVIDER=openai

# 备用模型
LLM_FALLBACK_API_KEY=your_fallback_key
LLM_FALLBACK_BASE_URL=https://api.minimax.chat/v1
LLM_FALLBACK_MODEL=MiniMax-Text-01
LLM_FALLBACK_PROVIDER=minimax
```

### 使用方式

```bash
# 运行单个任务
node index.js run "填写页面表单"

# 交互模式
npm run dev

# 列出可用工具
node index.js tools

# 保持浏览器开启
node index.js --keep-open run "任务描述"

# 启用详细日志
node index.js --verbose run "任务描述"
```

## 核心规则

> **重要**: 使用 Nova 时必须遵守以下规则，否则任务可能失败。

1. **页面访问** - 能直接访问则直接访问，遇登录页则使用提供的账号密码登录

2. **React 合成事件** - 必须使用 `react_fill`/`react_clear`/`react_clear_all`/`react_fill_multiple` 技能触发合成事件，否则数据不会落库

3. **点击确定** - 填写完成后需点击页面上的"确定"按钮

4. **丰富提示词** - 不要简化提示词，越详细越好

## 可用技能

| 技能 | 说明 |
|------|------|
| `react_fill` | 填写单个字段 |
| `react_clear` | 清除单个字段 |
| `react_fill_multiple` | 批量填写多个字段 |
| `react_clear_all` | 清空所有表单字段 |
| `react_select` | 下拉框选择 |
| `react_check` | 选中复选框/单选框 |
| `react_uncheck` | 取消选中复选框/单选框 |
| `browser_navigate` | 页面导航 |
| `browser_screenshot` | 页面截图 |
| `browser_click` | 点击元素 |
| `browser_wait` | 等待元素/条件 |

## 项目结构

```
nova/
├── index.js                    # CLI 入口
├── package.json               # 项目配置
├── .env                       # 环境变量
├── config/
│   ├── mcp-servers.js        # MCP 服务器配置
│   └── skills/                # 技能配置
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

## 测试账号

### 账号 1 (test.zcygov.cn)

```
账户：339900111111
密码：ZFCGuser@123456
```

### 账号 2 (staging.zcygov.cn)

```
账户：33990000236
密码：ZFCGuser@123456
```

## 代码规范

| 类型 | 约定 | 示例 |
|------|------|------|
| 文件名 | camelCase | `agent.js`, `mcpClient.js` |
| 变量/函数 | camelCase | `userInput`, `getSystemPrompt()` |
| 类名 | PascalCase | `Agent`, `LLMClient` |
| 常量 | UPPER_SNAKE_CASE | `DEFAULT_MAX_TOKENS` |
| 字符串 | 单引号 | `'hello world'` |
| 缩进 | 2 空格 | - |
| 模块 | ES Modules | `import ... from '...'` |

## License

MIT
