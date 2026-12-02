// The SDK can continue after an MCP startup failure even with
// failOnStartupError set. Fail before the root agent can call the model.
exports.name = 'devwisp-web-readiness';
exports.inject = ['tools'];
exports.apply = function (ctx, config) {
  if (!config.sessionId || typeof ctx.tools?.get !== 'function') {
    throw new Error('DEVWISP_WEB_TOOLS_UNAVAILABLE');
  }
  ctx.on('agent/created', ({ agent }) => {
    if (String(agent.session.id) !== config.sessionId) return;
    for (const name of ['mcp__devwisp_web__web_search', 'mcp__devwisp_web__web_fetch']) {
      if (!ctx.tools.get(name)) throw new Error('DEVWISP_WEB_TOOLS_UNAVAILABLE');
    }
  });
};
