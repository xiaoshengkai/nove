/**
 * Hello World Skill Handler
 */
const helloWorld = {
  name: 'hello_world',
  description: '一个简单的 Hello World 技能示例',
  category: 'example',

  parameters: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        description: '要问候的名字'
      },
      prefix: {
        type: 'string',
        description: '前缀，默认 "Hello"'
      }
    },
    required: ['name']
  },

  handler: async (params, context) => {
    const { name, prefix = 'Hello' } = params;
    return `${prefix}, ${name}!`;
  }
};

export default helloWorld;
