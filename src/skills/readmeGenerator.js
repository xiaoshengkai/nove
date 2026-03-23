import fs from 'fs/promises';
import path from 'path';
import logger from '../utils/logger.js';

/**
 * README Generator Skill - Generates README.md files using LLM
 */
const readmeGenerator = {
  name: 'readme_generator',
  description: 'Generate README.md files from project files using LLM',
  category: 'documentation',

  parameters: {
    type: 'object',
    properties: {
      projectPath: {
        type: 'string',
        description: 'Path to the project directory'
      },
      outputPath: {
        type: 'string',
        description: 'Path for the output README.md file'
      },
      template: {
        type: 'string',
        description: 'Template type: "default", "minimal", "detailed"'
      }
    },
    required: ['projectPath']
  },

  /**
   * Scan project files to understand the project structure
   * @param {string} projectPath - Path to project directory
   * @returns {Promise<Object>} - Project info
   */
  async scanProject(projectPath) {
    const info = {
      packageJson: null,
      readme: null,
      files: [],
      dirs: []
    };

    try {
      // Try to read package.json
      const packageJsonPath = path.join(projectPath, 'package.json');
      try {
        const content = await fs.readFile(packageJsonPath, 'utf-8');
        info.packageJson = JSON.parse(content);
      } catch (e) {
        // package.json not found
      }

      // Try to read existing README
      const readmePath = path.join(projectPath, 'README.md');
      try {
        info.readme = await fs.readFile(readmePath, 'utf-8');
      } catch (e) {
        // README not found
      }

      // List files
      const entries = await fs.readdir(projectPath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          if (!entry.name.startsWith('.') && entry.name !== 'node_modules') {
            info.dirs.push(entry.name);
          }
        } else {
          if (!entry.name.startsWith('.')) {
            info.files.push(entry.name);
          }
        }
      }

    } catch (error) {
      logger.error('Error scanning project:', error.message);
    }

    return info;
  },

  /**
   * Generate README content using LLM
   * @param {Object} projectInfo - Scanned project information
   * @param {Object} llm - LLM client instance
   * @param {string} template - Template type
   * @returns {Promise<string>} - Generated README content
   */
  async generateContent(projectInfo, llm, template = 'default') {
    const prompt = `You are a documentation generator. Generate a README.md for a project based on the following information:

Project Name: ${projectInfo.packageJson?.name || 'Unknown Project'}
Description: ${projectInfo.packageJson?.description || 'No description'}
Version: ${projectInfo.packageJson?.version || '1.0.0'}
Author: ${projectInfo.packageJson?.author || 'Unknown'}

Files in project:
${projectInfo.files.join('\n')}

Directories:
${projectInfo.dirs.join('\n')}

Existing README (if any):
${projectInfo.readme?.substring(0, 1000) || 'No existing README'}

Please generate a comprehensive README.md file.
Use template type: ${template}

Include:
1. Project title and badges
2. Brief description
3. Installation instructions
4. Usage examples
5. Contributing guidelines
6. License

Write in Markdown format. Be concise but informative.`;

    try {
      const content = await llm.complete(prompt);
      return content;
    } catch (error) {
      logger.error('Error generating README content:', error.message);
      throw error;
    }
  },

  /**
   * Handler function for the skill
   */
  handler: async (params, context) => {
    const { projectPath, outputPath, template = 'default' } = params;
    const { llm } = context;

    if (!llm) {
      throw new Error('LLM client is required for README generation');
    }

    logger.info('Generating README for:', projectPath);

    // Scan project
    const projectInfo = await readmeGenerator.scanProject(projectPath);
    logger.debug('Scanned project files:', projectInfo.files.length);

    // Generate content
    const content = await readmeGenerator.generateContent(projectInfo, llm, template);

    // Determine output path
    const finalOutputPath = outputPath || path.join(projectPath, 'README.md');

    // Write to file
    await fs.writeFile(finalOutputPath, content, 'utf-8');
    logger.success(`README generated at: ${finalOutputPath}`);

    return {
      success: true,
      outputPath: finalOutputPath,
      contentLength: content.length
    };
  }
};

/**
 * Update existing README skill
 */
const updateReadme = {
  name: 'readme_updater',
  description: 'Update an existing README.md file',
  category: 'documentation',

  parameters: {
    type: 'object',
    properties: {
      readmePath: {
        type: 'string',
        description: 'Path to the existing README.md'
      },
      updateType: {
        type: 'string',
        description: 'Type of update: "add_toc", "add_badges", "format", "expand"'
      }
    },
    required: ['readmePath']
  },

  handler: async (params, context) => {
    const { readmePath, updateType = 'format' } = params;

    try {
      const content = await fs.readFile(readmePath, 'utf-8');
      
      let updatedContent = content;

      switch (updateType) {
        case 'add_toc':
          // Simple TOC addition
          const lines = content.split('\n');
          const tocLines = ['## Table of Contents', ''];
          let currentLevel = 0;
          
          for (const line of lines) {
            const match = line.match(/^(#{1,6})\s+(.+)$/);
            if (match) {
              const level = match[1].length;
              const title = match[2];
              const anchor = title.toLowerCase().replace(/[^\w]+/g, '-');
              tocLines.push(`${'  '.repeat(level - 1)}- [${title}](#${anchor})`);
            }
          }
          
          // Insert TOC after first heading
          const insertIndex = content.indexOf('\n', content.indexOf('# '));
          updatedContent = content.slice(0, insertIndex) + '\n' + tocLines.join('\n') + content.slice(insertIndex);
          break;

        case 'format':
          // Basic formatting improvements
          updatedContent = content
            .replace(/\r\n/g, '\n')
            .replace(/\n{3,}/g, '\n\n');
          break;

        default:
          logger.warn('Unknown update type, keeping original content');
      }

      await fs.writeFile(readmePath, updatedContent, 'utf-8');
      logger.success(`README updated at: ${readmePath}`);

      return {
        success: true,
        readmePath,
        updateType
      };
    } catch (error) {
      logger.error('Error updating README:', error.message);
      throw error;
    }
  }
};

export default {
  readmeGenerator,
  updateReadme
};
