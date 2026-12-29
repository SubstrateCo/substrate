import { presenceReconnectGraceMs } from "@substrate/contracts/presence";

/**
 * How often a server rereads presence preferences and watch authorization without a hint. Hints
 * deliver changes at once; this is the backstop for a lost one.
 */
export const presenceCheckMs = 5 * 60_000;
/** Preferences not reread within this time make a person offline, and a stale watch fails. */
export const presenceDeadlineMs = presenceCheckMs + 30_000;

// Every mutation, expiry, aggregate and publication is serialized by Valkey.
export const presenceLeaseScript = `
local key, due, fence = KEYS[1], KEYS[2], KEYS[3]
local op, person, connection = ARGV[1], ARGV[2], ARGV[3]
local sequence = tonumber(ARGV[4])
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local preference = ARGV[6]
if preference ~= '' then
  local incoming = cjson.decode(preference)
  local previous = redis.call('HGET', key, 'preference')
  local old = previous and cjson.decode(previous) or nil
  if not old or incoming.revision > old.revision
    or incoming.revision == old.revision and incoming.checkedAt >= (old.checkedAt or 0) then
    redis.call('HSET', key, 'preference', preference)
  end
end
local accepted = true
local closing = op == 'close' or op == 'disconnect'
local lost = false
if op == 'open' or op == 'renew' or closing then
  local old = redis.call('GET', fence)
  local previous = old and cjson.decode(old) or nil
  local allowed = not previous and op == 'open'
    or previous and sequence > previous[1] and previous[2] ~= 'closed'
      and previous[3] > now and redis.call('HEXISTS', key, 'preference') == 1
  if closing and (not previous or sequence > previous[1]) then allowed = true end
  accepted = not not allowed
  if allowed then
    local activity = closing and 'closed' or ARGV[5]
    local record = cjson.encode({sequence, activity, now + 75000})
    redis.call('SET', fence, record, 'PX', 75000)
    if closing then
      lost = redis.call('HDEL', key, 'c:' .. connection) == 1 and op == 'disconnect'
    else redis.call('HSET', key, 'c:' .. connection, record) end
  end
end
local active, away, nextDue, remaining = false, false, nil, false
local desktopUntil = 0
local fields = redis.call('HGETALL', key)
for i = 1, #fields, 2 do
  if string.sub(fields[i], 1, 2) == 'c:' then
    local lease = cjson.decode(fields[i + 1])
    if lease[3] <= now then
      redis.call('HDEL', key, fields[i])
    else
      remaining = true
      if not nextDue or lease[3] < nextDue then nextDue = lease[3] end
      if lease[2] == 'active' then active = true end
      if lease[2] == 'active' and string.sub(fields[i], 1, 10) == 'c:desktop:' then
        desktopUntil = math.max(desktopUntil, lease[3])
      end
      if lease[2] == 'away' then away = true end
    end
  end
end
-- Retain only the displayed state. A lost connection cannot renew or suppress a push.
local previousState = redis.call('HGET', key, 'state') or 'offline'
local grace = tonumber(redis.call('HGET', key, 'graceUntil'))
if grace and (grace <= now or (accepted and (op == 'renew' or op == 'close'))) then
  redis.call('HDEL', key, 'graceUntil')
  grace = nil
end
if lost and not remaining and not grace and previousState ~= 'offline' then
  grace = now + ${presenceReconnectGraceMs}
  redis.call('HSET', key, 'graceUntil', grace)
end
if grace then
  remaining = true
  if not nextDue or grace < nextDue then nextDue = grace end
  active = active or previousState == 'active'
  away = away or previousState == 'away'
end
local state = 'offline'
local rawPreference = redis.call('HGET', key, 'preference')
local revision = 0
if rawPreference then
  local p = cjson.decode(rawPreference)
  revision = p.revision
  local freshUntil = (p.checkedAt or 0) + ${presenceDeadlineMs}
  if (active or away) and freshUntil > now and (not nextDue or freshUntil < nextDue) then
    nextDue = freshUntil
  end
  local mode = p.mode
  if mode == 'away' and p.expiresAt > 0 then
    if p.expiresAt <= now then
      mode = 'automatic'
      local notice = tostring(p.revision) .. ':' .. tostring(p.expiresAt)
      if (active or away) and redis.call('HGET', key, 'expirationNotice') ~= notice then
        redis.call('PUBLISH', ARGV[7] .. ':preferences:' .. person, cjson.encode({
          type = 'preferences', userId = person, organizationId = cjson.null
        }))
        redis.call('HSET', key, 'expirationNotice', notice)
      end
    elseif active or away then
      if not nextDue or p.expiresAt < nextDue then nextDue = p.expiresAt end
    end
  end
  if freshUntil > now and mode ~= 'offline' and (active or away) then
    state = (mode == 'away' or not active) and 'away' or 'active'
  end
end
if previousState ~= state then
  redis.call('PUBLISH', ARGV[7] .. ':state:' .. person, cjson.encode({
    type = 'state', userId = person, state = state
  }))
end
if remaining then
  redis.call('HSET', key, 'state', state, 'desktopUntil', desktopUntil)
  redis.call('PERSIST', key)
  redis.call('ZADD', due, nextDue, person)
else
  if revision > 0 then
    redis.call('HDEL', key, 'state', 'desktopUntil')
    redis.call('PEXPIRE', key, 3600000)
  else
    redis.call('DEL', key)
  end
  redis.call('ZREM', due, person)
end
return cjson.encode({state, accepted})
`;
