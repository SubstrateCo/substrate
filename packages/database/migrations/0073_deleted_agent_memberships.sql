UPDATE messaging_participants AS participant
SET left_at = COALESCE(participant.left_at, agent.deleted_at, now()),
    consented_at = NULL
FROM actors AS actor
LEFT JOIN user_agents AS agent ON agent.id = actor.user_agent_id
WHERE participant.actor_entity_id = actor.entity_id
  AND actor.type = 'agent'
  AND (agent.id IS NULL OR agent.deleted_at IS NOT NULL)
  AND (participant.left_at IS NULL OR participant.consented_at IS NOT NULL);
