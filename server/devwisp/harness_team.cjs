// Apply the web conversation's saved selection through Harness's native service.
// Children inherit their root's board and mode; never overwrite their selection.
exports.name = 'devwisp-agent-team';
exports.inject = ['agentTeams'];
exports.apply = function (ctx, config) {
  ctx.on('agent/created', async ({ agent }) => {
    if (String(agent.session.id) !== config.sessionId) return;
    await ctx.agentTeams.setEnabled(agent, config.enabled === true);
  });
};
