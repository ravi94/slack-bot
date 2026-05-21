# AI Slack Bot Requirements

## Objective
Build an AI-powered Slack bot that supports natural conversation in channels and keeps replies context-aware within a single Slack thread.

## Functional Requirements
1. The bot can be added to a Slack channel.
2. A conversation starts when a user tags (`@bot`) the bot and asks a question in a channel message.
3. Bot responds in the same thread as the tagged message.
4. Any user reply in that thread must be treated as part of the same conversation context.
5. Bot should use AI-generated responses for each conversation turn.
6. Conversation should end when user sends `end` or `bye` in the active thread.
7. After conversation is ended, further replies in that ended thread should not continue prior context; bot should instruct user to start a new conversation.
8. A fresh top-level tagged message should always start a new conversation.

## Conversation Lifecycle Rules
1. New conversation key: `channel_id + root_thread_ts`.
2. Context is isolated per thread.
3. Conversation states:
   - `active`
   - `ended`
4. Only `active` conversations can accept additional context turns.

## Non-Functional Requirements
1. Persist conversation and message history in SQLite.
2. Ignore bot-generated events to avoid loops.
3. Keep setup simple for local development.
4. Configure secrets and runtime parameters via environment variables.

## Acceptance Criteria
1. Bot responds when tagged in a channel.
2. Thread replies produce context-aware answers.
3. `end`/`bye` ends current thread conversation.
4. New top-level mention starts a fresh conversation.
5. Conversation state and history survive process restart.
