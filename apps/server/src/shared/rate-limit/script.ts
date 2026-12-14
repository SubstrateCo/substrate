// One bounded atomic operation. Server time avoids clock skew between API replicas.
export const rateLimitScript = `
local key = KEYS[1]
local kind = ARGV[1]
local capacity = tonumber(ARGV[2])
local interval = tonumber(ARGV[3])
local cost = tonumber(ARGV[4])
if kind == 'window' then
  local count = tonumber(redis.call('GET', key) or '0')
  local ttl = redis.call('PTTL', key)
  if count + cost > capacity then
    return {0, math.max(1, ttl)}
  end
  if ttl <= 0 then ttl = interval end
  redis.call('SET', key, count + cost, 'PX', ttl)
  return {1, 0}
end
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local state = redis.call('HMGET', key, 'tokens', 'at')
local tokens = tonumber(state[1]) or capacity
local at = tonumber(state[2]) or now
tokens = math.min(capacity, tokens + math.max(0, now - at) * interval / 1000)
local allowed = tokens >= cost
local retry = 0
if allowed then
  tokens = tokens - cost
else
  retry = math.ceil((cost - tokens) / interval * 1000)
end
redis.call('HSET', key, 'tokens', tokens, 'at', now)
redis.call('PEXPIRE', key, math.max(1, math.ceil((capacity - tokens) / interval * 1000)))
return {allowed and 1 or 0, retry}
`;
