import fs from 'fs/promises';
import path from 'path';
import logger from '../utils/logger.js';

/**
 * Skill Registry - Manages skill registration and discovery
 */
class SkillRegistry {
  constructor() {
    this.skills = new Map();
    this.skillHandlers = new Map();
  }

  /**
   * Register a skill
   * @param {string} name - Skill name
   * @param {Object} skill - Skill definition
   */
  register(name, skill) {
    const skillDef = {
      name,
      description: skill.description || '',
      parameters: skill.parameters || {},
      handler: skill.handler,
      category: skill.category || 'general'
    };

    this.skills.set(name, skillDef);
    
    if (skill.handler) {
      this.skillHandlers.set(name, skill.handler);
    }

    logger.debug(`Registered skill: ${name}`);
  }

  /**
   * Register multiple skills at once
   * @param {Array} skills - Array of skill definitions
   */
  registerMany(skills) {
    for (const skill of skills) {
      this.register(skill.name, skill);
    }
    logger.info(`Registered ${skills.length} skills`);
  }

  /**
   * Get a skill by name
   * @param {string} name - Skill name
   * @returns {Object|null} - Skill definition
   */
  get(name) {
    return this.skills.get(name) || null;
  }

  /**
   * Get all registered skills
   * @returns {Array} - Array of skill definitions
   */
  getAll() {
    return Array.from(this.skills.values());
  }

  /**
   * Get skills by category
   * @param {string} category - Category name
   * @returns {Array} - Array of skill definitions
   */
  getByCategory(category) {
    return this.getAll().filter(skill => skill.category === category);
  }

  /**
   * Find skills matching a query
   * @param {string} query - Search query
   * @returns {Array} - Matching skills
   */
  search(query) {
    const lowerQuery = query.toLowerCase();
    return this.getAll().filter(skill => 
      skill.name.toLowerCase().includes(lowerQuery) ||
      skill.description.toLowerCase().includes(lowerQuery)
    );
  }

  /**
   * Execute a skill
   * @param {string} name - Skill name
   * @param {Object} params - Skill parameters
   * @returns {Promise<any>} - Skill execution result
   */
  async execute(name, params = {}) {
    const skill = this.skills.get(name);
    
    if (!skill) {
      throw new Error(`Skill "${name}" not found`);
    }

    const handler = this.skillHandlers.get(name);
    
    if (!handler) {
      throw new Error(`No handler for skill "${name}"`);
    }

    logger.debug(`Executing skill: ${name}`, params);
    
    try {
      const result = await handler(params);
      logger.debug(`Skill ${name} completed`);
      return result;
    } catch (error) {
      logger.error(`Skill "${name}" execution failed:`, error.message);
      throw error;
    }
  }

  /**
   * List all skill names
   * @returns {Array<string>} - Array of skill names
   */
  list() {
    return Array.from(this.skills.keys());
  }

  /**
   * Check if a skill exists
   * @param {string} name - Skill name
   * @returns {boolean}
   */
  has(name) {
    return this.skills.has(name);
  }

  /**
   * Remove a skill
   * @param {string} name - Skill name
   */
  remove(name) {
    this.skills.delete(name);
    this.skillHandlers.delete(name);
    logger.debug(`Removed skill: ${name}`);
  }

  /**
   * Clear all skills
   */
  clear() {
    this.skills.clear();
    this.skillHandlers.clear();
    logger.debug('Cleared all skills');
  }

  /**
   * Load skills from a markdown file
   * @param {string} filePath - Path to the markdown file
   */
  async loadFromMarkdown(filePath) {
    try {
      const content = await fs.readFile(filePath, 'utf-8');
      const skill = this.parseMarkdownSkill(content, filePath);
      
      if (skill.handlerPath) {
        const handlerModule = await import(skill.handlerPath);
        skill.handler = handlerModule.default || handlerModule;
      }

      this.register(skill.name, skill);
      logger.success(`Loaded skill from: ${filePath}`);
    } catch (error) {
      logger.error(`Failed to load skill from ${filePath}:`, error.message);
      throw error;
    }
  }

  /**
   * Load skills from a directory of markdown files
   * @param {string} dirPath - Path to directory containing .md files
   */
  async loadFromDirectory(dirPath) {
    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      const mdFiles = entries
        .filter(e => e.isFile() && e.name.endsWith('.md'))
        .map(e => path.join(dirPath, e.name));

      for (const file of mdFiles) {
        await this.loadFromMarkdown(file);
      }

      logger.info(`Loaded ${mdFiles.length} skills from directory: ${dirPath}`);
    } catch (error) {
      logger.error('Failed to load skills from directory:', error.message);
      throw error;
    }
  }

  /**
   * Parse markdown content into skill definition
   * @param {string} content - Markdown content
   * @param {string} filePath - Source file path (for resolving handler path)
   * @returns {Object} - Skill definition
   */
  parseMarkdownSkill(content, filePath) {
    const lines = content.split('\n');
    const skill = {
      name: '',
      description: '',
      category: 'general',
      parameters: { type: 'object', properties: {}, required: [] },
      handlerPath: null
    };

    let inParameters = false;
    let currentSection = '';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      if (line.startsWith('# ') && !skill.name) {
        skill.name = line.substring(2).trim();
        continue;
      }

      if (line.toLowerCase() === '## category') {
        currentSection = 'category';
        continue;
      }

      if (line.toLowerCase() === '## parameters') {
        inParameters = true;
        currentSection = 'parameters';
        continue;
      }

      if (line.toLowerCase() === '## handler') {
        currentSection = 'handler';
        continue;
      }

      if (line.startsWith('## ')) {
        inParameters = false;
        currentSection = '';
        continue;
      }

      if (currentSection === 'category' && line) {
        skill.category = line.toLowerCase();
        continue;
      }

      if (currentSection === 'handler' && line.startsWith('handler:')) {
        const handlerPath = line.substring(8).trim();
        const dir = path.dirname(filePath);
        skill.handlerPath = path.resolve(dir, handlerPath);
        continue;
      }

      if (inParameters && line.startsWith('|') && !line.includes('---')) {
        const parts = line.split('|').map(p => p.trim()).filter(p => p);
        if (parts.length >= 3 && parts[0] !== 'Name') {
          const paramName = parts[0];
          const paramType = parts[1].toLowerCase();
          const required = parts[2].toLowerCase() === 'yes' || parts[2].toLowerCase() === 'true';
          const description = parts[3] || '';

          skill.parameters.properties[paramName] = {
            type: paramType,
            description
          };

          if (required) {
            skill.parameters.required.push(paramName);
          }
        }
      }

      if (!skill.description && line && !line.startsWith('#') && !line.startsWith('|') && !line.startsWith('```')) {
        skill.description = line;
      }
    }

    if (!skill.name) {
      throw new Error('Skill name not found in markdown file');
    }

    return skill;
  }
}

export default new SkillRegistry();
