// One bounded atomic operation. Server time avoids clock skew between API replicas.
export const rateLimitScript = `
local key = KEYS[1]
local kind = ARGV[1]
local capacity = tonumber(ARGV[2])
local interval = tonumber(ARGV[3])
local cost = tonumber(ARGV[4])
local function valid(value)
  return value and value >= 0 and value < math.huge
end
if kind == 'window' then
  local count = tonumber(redis.call('GET', key) or '0')
  if not valid(count) or count % 1 ~= 0 then
    return redis.error_reply('Invalid rate-limit counter')
  end
  local ttl = redis.call('PTTL', key)
  if count + cost > capacity then
    return {0, math.max(1, ttl)}
  end
  if ttl < 0 then ttl = interval end
  ttl = math.max(1, ttl)
  redis.call('SET', key, count + cost, 'PX', ttl)
  return {1, 0}
end
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local state = redis.call('HMGET', key, 'tokens', 'at')
local tokens = tonumber(state[1])
local at = tonumber(state[2])
if not state[1] and not state[2] and redis.call('EXISTS', key) == 0 then
  tokens, at = capacity, now
elseif not valid(tokens) or not valid(at) then
  return redis.error_reply('Invalid rate-limit bucket')
end
tokens = math.min(capacity, tokens + math.max(0, now - at) * interval / 1000)
local allowed = tokens >= cost
if allowed then
  tokens = tokens - cost
  redis.call('HSET', key, 'tokens', tokens, 'at', now)
  redis.call('PEXPIRE', key, math.max(1, math.ceil((capacity - tokens) / interval * 1000)))
  return {1, 0}
end
local retry = math.ceil((cost - tokens) / interval * 1000)
return {0, retry}
`;
