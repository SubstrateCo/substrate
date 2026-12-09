ALTER TABLE "agent_subscriptions" DROP CONSTRAINT "agent_subscriptions_scope_conversation_fk";
--> statement-breakpoint
ALTER TABLE "agent_subscriptions" ADD CONSTRAINT "agent_subscriptions_scope_conversation_fk" FOREIGN KEY ("scope_conversation_id") REFERENCES "public"."messaging_conversations"("id") ON DELETE cascade ON UPDATE no action;