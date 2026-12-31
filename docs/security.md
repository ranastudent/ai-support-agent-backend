# How accounts are protected

[Back to the README](../README.md)

- **Tenant isolation:** every table has a row-level security policy. The API logs in to Postgres as `app_user`, which cannot bypass the policies, and names the tenant at the start of each transaction. Without a tenant, every table looks empty. A test fails if a new table has no policy.
- **Roles:** every route names the lowest role that may use it, and a test checks all of them for each role. The role is in the access token. When the owner changes or removes a member, older tokens of that member stop working at once.
- **Invitations:** a link with a random token that works once, for 7 days. Only its hash is stored. The app sends no email, so the owner gives the link to the person.
- **Passwords:** hashed with scrypt and a random salt.
- **Login:** a 15-minute access token, plus a refresh token in a cookie that scripts cannot read. The refresh token changes on every use. Using an old one again ends the session.
- **Google:** the browser sends the ID token from Google's button, and the API checks its signature, audience, issuer, expiry and that Google verified the email. Accounts are matched by Google's account id, never by email. A password account is connected to Google only by its logged-in owner, and only when both emails are the same.
- **Guessing:** 10 login attempts per email, and 30 signup, login or Google attempts per visitor and 300 per connecting address, in 15 minutes. The counters are in memory, so a restart clears them.

Known limits: the email of a password account is verified only by connecting Google, so someone can sign up with an email that is not theirs. There is no password reset, a Google account cannot add a password later, and signup reveals whether an email already has an account. After logout, an access token that was already issued works until it expires.
