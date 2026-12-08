-- SPA-647: any user can remove a chat from their list. Everyone else leaves
-- the chat's group in CometChat (the chat shows they left); admins see every
-- chat of a customer whether they're in it or not, so for them "remove" only
-- hides it, here: the chat group ids they hid. Starting a chat about the
-- same topic again shows it again (hooks/use-user-layout.ts).
-- Same row and RLS as the rest of the user's layout (20261112120000_user_layout.sql).

ALTER TABLE portal.user_layout ADD COLUMN IF NOT EXISTS hidden_chats text[] NOT NULL DEFAULT '{}';
