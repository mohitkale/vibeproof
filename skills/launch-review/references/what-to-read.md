# What to read by hand

Use only the parts that fit the project. For each problem you find, note the file and line.

## Access

- Follow one request from the browser to the database. Where is the user checked? A check in the page or in a menu does not protect the data.
- Middleware (code that runs before every request) can miss addresses. Compare its list of paths with the real addresses.
- Look at lists and searches, not only single records. Do they filter by the signed-in user?
- Who can become an admin? Look at sign-up, profile updates and invitations.
- When does a sign-in end? Does it end after a password change?
- Password reset: does the link work once, and end after a short time?
- File downloads: can someone guess the address of another user's file?

## Web attacks

- **CSRF:** the sign-in is a cookie with `SameSite=None`, or a `GET` address changes data. Can another website send that request?
- **XSS:** follow text that users write to every place that shows it, also emails, PDF files and admin pages. Is a link such as `javascript:...` accepted as a website or profile address?
- **Uploads:** which file types are accepted, how big, and are they served from your own address? An uploaded `.html` or `.svg` file can run a script there.
- **Links from users:** where does the app send a visitor after the sign-in? Only to its own pages?
- **Python, PHP, Ruby and Go:** the script knows few patterns for these. Read the database commands, templates and system commands yourself.

## Supabase

- A table needs row level security **and** rules. Without rules, nobody can read it. With `true` as the rule, everyone can.
- `update` needs `using` and `with check`. Without the second, a user can give a row to someone else.
- Rules protect rows, not columns. Can a user change their own `role`, `plan` or `credits`?
- The secret or `service_role` key skips all rules. Every place that uses it needs its own checks.
- `security definer` functions and views run with the owner's rights.
- Tables made in the dashboard are not in the migration files. Ask the user to run the security check under Advisors.

Source: https://supabase.com/docs/guides/database/postgres/row-level-security

## Firebase

- A rule on a folder does not cover the folders inside it, unless it uses `{name=**}`.
- Check that new data has the right shape. Otherwise a user can save any field.
- Web API keys are public by design. The rules are the protection.

Source: https://firebase.google.com/docs/rules/insecure-rules

## Payments

- The plan changes only after a verified message from the provider, never on the "thank you" page.
- What happens after a failed payment, a refund or a cancelled plan?
- Are test keys and live keys kept apart?
- The signature check needs the raw request body. A parsed body fails.

Source: https://docs.stripe.com/webhooks

## AI features

- Can text from a user, a web page or a file make the AI use a tool or show another user's data?
- Is AI output shown as HTML or used in a database command?
- What does one very active user cost in a day?

## Start-up in the browser

- Reading or writing `localStorage` throws an error when the browser blocks site data. Without a `try`, can that stop the app before the first screen?
- What does the user see when the first request, a big file, the 3D view, the camera or the microphone is not available? A spinner that never ends is a problem.
- Do strong movement and flashes stop when the device asks for less motion?

## Errors and releases

- Pick the three most important actions. What does the user see when the database, the payment provider or the AI service fails?
- If step 2 of 3 fails, is the data half saved?
- Can the version from before still run after the newest migration?
- Do scheduled jobs and emails run twice when something is retried?

## Growth

- Which table grows fastest? Which page reads it?
- With many short-lived servers, does each one open its own database connections?
- Are uploads kept in storage, and not on the server's own disk?

## Made-up code

- Functions that always return success, sample data shown as real, "TODO" in important places, test accounts and hidden admin addresses.
- Package names that you do not know. Look at their page, not only at the name.
