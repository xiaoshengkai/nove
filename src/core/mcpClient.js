import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ListToolsResultSchema, CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import logger from '../utils/logger.js';

/**
 * MCP 客户端管理器 - 管理与 MCP 服务器的连接
 */
class MCPClientManager {
  constructor() {
    this.clients = new Map();
    this.tools = new Map();
  }

  /**
   * 加载 MCP 服务器配置并初始化客户端
   * @param {Array} serverConfigs - 服务器配置数组
   */
  async initializeServers(serverConfigs) {
    logger.info('正在初始化 MCP 服务器...');
    
    for (const config of serverConfigs) {
      await this.addServer(config);
    }
    
    logger.success(`已初始化 ${this.clients.size} 个 MCP 服务器`);
  }

  /**
   * 添加单个 MCP 服务器
   * @param {Object} config - 服务器配置
   */
  async addServer(config) {
    const { name, command, args = [], env = {} } = config;
    
    try {
      logger.info(`正在连接 MCP 服务器: ${name}`);
      
      const transport = new StdioClientTransport({
        command,
        args,
        env: { ...process.env, ...env }
      });

      const client = new Client({
        name: `${name}`,
        version: '1.0.0'
      }, {
        capabilities: {}
      });

      await client.connect(transport);
      
      // 从服务器获取可用工具
      const toolList = await client.request(
        { method: 'tools/list' },
        ListToolsResultSchema
      );

      this.clients.set(name, { client, transport, config });
      
      // 注册该服务器的工具
      for (const tool of toolList.tools || []) {
        const toolKey = `${name}/${tool.name}`;
        this.tools.set(toolKey, {
          ...tool,
          server: name,
          handler: (args) => this.callTool(name, tool.name, args)
        });
      }

      logger.success(`MCP 服务器 "${name}" 已连接，包含 ${toolList.tools?.length || 0} 个工具`);
    } catch (error) {
      logger.error(`连接 MCP 服务器 "${name}" 失败:`, error.message);
    }
  }

  /**
   * 调用 MCP 服务器上的工具
   * @param {string} serverName - 服务器名称
   * @param {string} toolName - 工具名称
   * @param {Object} args - 工具参数
   * @returns {Promise<any>} - 工具结果
   */
  async callTool(serverName, toolName, args = {}) {
    const server = this.clients.get(serverName);
    
    if (!server) {
      throw new Error(`MCP server "${serverName}" not found`);
    }

    try {
      logger.debug(`正在调用工具 ${serverName}/${toolName}:`, args);
      
      const result = await server.client.request(
        {
          method: 'tools/call',
          params: {
            name: toolName,
            arguments: args
          }
        },
        CallToolResultSchema
      );

      logger.debug(`工具 ${toolName} 结果:`, result);
      return result;
    } catch (error) {
      logger.error(`工具调用失败: ${serverName}/${toolName}`, error.message);
      throw error;
    }
  }

  /**
   * 获取所有可用工具
   * @returns {Array} - 工具定义数组
   */
  getAllTools() {
    return Array.from(this.tools.values());
  }

  /**
   * 根据名称获取工具
   * @param {string} toolKey - 工具键 (serverName/toolName)
   * @returns {Object|null} - 工具定义
   */
  getTool(toolKey) {
    return this.tools.get(toolKey) || null;
  }

  /**
   * 获取所有工具键
   * @returns {Array<string>} - 工具键数组
   */
  getToolKeys() {
    return Array.from(this.tools.keys());
  }

  /**
   * 断开所有服务器连接
   */
  async disconnectAll() {
    logger.info('正在断开所有 MCP 服务器连接...');
    
    for (const [name, server] of this.clients) {
      try {
        await server.client.close();
        logger.debug(`已断开与 ${name} 的连接`);
      } catch (error) {
        logger.warn(`断开 ${name} 时出错:`, error.message);
      }
    }
    
    this.clients.clear();
    this.tools.clear();
  }
}

export default new MCPClientManager();
