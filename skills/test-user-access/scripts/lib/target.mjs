// Copied from shared/target.mjs by scripts/sync-shared.mjs. Edit that file, not this one.
// Decides whether a test may send requests to an address. Your own computer is fine.
// Anything else needs the user's clear yes, and a name that looks like a test site.
export const isLocal = host => /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|\[::1\])$/.test(host);
const TEST_NAME = /(^|[.-])(test|testing|staging|stage|dev|develop|development|preview|qa|sandbox|demo|uat)(\d*)([.-]|$)/;

export function checkTarget(address, { confirmedHost, notProduction } = {}) {
  let url;
  try { url = new URL(address); } catch { throw new Error("Give a full address, such as http://localhost:3000"); }
  if (!/^https?:$/.test(url.protocol)) throw new Error("The address must start with http:// or https://");
  if (url.username || url.password) throw new Error("Do not put a password in the address.");
  const host = url.hostname.toLowerCase();
  if (isLocal(host)) return { url, local: true };
  if (confirmedHost?.toLowerCase() !== host) throw new Error(`${host} is not on this computer. Ask the user: "Is ${host} yours, and is it a test site?" After a clear yes, add --my-test-site ${host}`);
  // The last part of a name does not count: example.dev is a normal public site.
  if (!TEST_NAME.test(host.split(".").slice(0, -1).join(".")) && !notProduction) throw new Error(`${host} looks like a live site, so the test did not start. Use a test site. Only if the user says that this host is not the live site, add --not-production`);
  return { url, local: false };
}
