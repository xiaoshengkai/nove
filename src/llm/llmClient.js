import axios from 'axios';
import logger from '../utils/logger.js';

/**
 * LLM 客户端 - 用于与语言模型 API 交互
 */
class LLMClient {
  constructor(config = {}) {
    this.apiKey = config.apiKey || process.env.LLM_API_KEY;
    this.baseURL = config.baseURL || process.env.LLM_BASE_URL || 'https://api.openai.com/v1';
    this.model = config.model || process.env.LLM_MODEL || 'gpt-4';
    this.provider = config.provider || 'openai';
    this.maxTokens = config.maxTokens || 2000;
    this.temperature = config.temperature || 0.7;
    this.isMinimax = this.baseURL.includes('minimax');
    this.isAnthropic = this.provider === 'anthropic';
    
    logger.info('LLM Request Info:', { baseURL: this.baseURL, model: this.model, provider: this.provider });
    

    this.client = axios.create({
      baseURL: this.baseURL,
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json'
      }
    });
  }

  /**
   * 发送聊天完成请求
   * @param {Array} messages - 消息对象数组
   * @param {Object} options - 附加选项
   * @returns {Promise<string>} - 响应内容
   */
  async chat(messages, options = {}) {
    try {
      logger.debug('正在发送请求到 LLM:', { model: this.model, messages: messages.length, provider: this.provider });

      let response;
      
      if (this.isAnthropic) {
        response = await this.client.post('/v1/messages', {
          model: options.model || this.model,
          messages: this.convertToAnthropicFormat(messages),
          max_tokens: options.maxTokens || this.maxTokens,
          temperature: options.temperature || this.temperature
        });
        
        if (!response.data?.content?.[0]?.text) {
          logger.error('Anthropic API 响应异常:', JSON.stringify(response.data).substring(0, 200));
          throw new Error('Anthropic API 响应格式异常');
        }
        
        const content = response.data.content[0].text;
        logger.debug('收到 LLM 响应:', content.substring(0, 100) + '...');
        return content;
      } else if (this.isMinimax) {
        // MiniMax API 格式
        response = await this.client.post('/text/chatcompletion_v2', {
          model: options.model || this.model,
          messages,
          max_tokens: options.maxTokens || this.maxTokens,
          temperature: options.temperature || this.temperature
        });
        
        if (!response.data?.choices?.[0]?.message) {
          logger.error('MiniMax API 响应异常:', JSON.stringify(response.data).substring(0, 200));
          throw new Error('MiniMax API 响应格式异常');
        }
        
        const message = response.data.choices[0].message;
        const content = message.content || message.reasoning_content || '';
        logger.debug('收到 LLM 响应:', content.substring(0, 100) + '...');
        return content;
      } else {
        // OpenAI 兼容格式
        response = await this.client.post('/chat/completions', {
          model: options.model || this.model,
          messages,
          max_tokens: options.maxTokens || this.maxTokens,
          temperature: options.temperature || this.temperature,
          ...options
        });

        if (!response.data?.choices?.[0]?.message) {
          logger.error('OpenAI API 响应异常:', JSON.stringify(response.data).substring(0, 200));
          throw new Error('OpenAI API 响应格式异常');
        }
        
        const content = response.data.choices[0].message.content || '';
        logger.debug('收到 LLM 响应:', content.substring(0, 100) + '...');
        
        return content;
      }
    } catch (error) {
      logger.error('LLM 请求失败:', error.message);
      if (error.response?.data) {
        logger.error('LLM 错误详情:', JSON.stringify(error.response.data).substring(0, 500));
      }
      throw new Error(`LLM 请求失败: ${error.message}`);
    }
  }

  /**
   * 转换消息格式为 Anthropic 格式
   * @param {Array} messages - OpenAI 格式的消息数组
   * @returns {Array} - Anthropic 格式的消息数组
   */
  convertToAnthropicFormat(messages) {
    return messages.map(msg => ({
      role: msg.role === 'assistant' ? 'assistant' : msg.role,
      content: msg.content
    }));
  }

  /**
   * 发送简单的文本提示
   * @param {string} prompt - 提示文本
   * @param {Object} options - 附加选项
   * @returns {Promise<string>} - 响应内容
   */
  async complete(prompt, options = {}) {
    const messages = [{ role: 'user', content: prompt }];
    return this.chat(messages, options);
  }

  /**
   * 设置 API 密钥
   * @param {string} apiKey - 新的 API 密钥
   */
  setApiKey(apiKey) {
    this.apiKey = apiKey;
    this.client.defaults.headers['Authorization'] = `Bearer ${apiKey}`;
  }

  /**
   * 设置模型
   * @param {string} model - 模型名称
   */
  setModel(model) {
    this.model = model;
  }
}

export default LLMClient;
