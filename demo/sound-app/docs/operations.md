# Running Tiny Notes

- **Backups:** the database host makes one each day. We restore one into a test project every month.
- **Undo a release:** promote the previous deployment. Migrations only add things, so the old code still works.
- **Alerts:** the log line `"level":"error"` sends an alert to the owner.
- **Spending:** the AI provider has a monthly limit, and each user has a daily limit.
