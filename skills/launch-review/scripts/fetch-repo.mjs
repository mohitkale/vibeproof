#!/usr/bin/env node
// Makes a temporary copy of a public GitHub repository, and deletes it again.
//   node fetch-repo.mjs get https://github.com/owner/repo
//   node fetch-repo.mjs delete <folder that "get" printed>
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MARKER = ".vibeproof-copy";

export function parseLink(link) {
  const m = /^(?:https:\/\/(?:www\.)?github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:\/tree\/([A-Za-z0-9][A-Za-z0-9._/-]{0,200}))?\/?(?:[?#].*)?$/.exec(link.trim());
  if (!m || /^\.+$/.test(m[2]) || m[3]?.includes("..")) throw new Error("Give a link such as https://github.com/owner/repo");
  return { url: `https://github.com/${m[1]}/${m[2]}.git`, name: `${m[1]}/${m[2]}`, branch: m[3] };
}

// The settings switch off everything in a repository that could run a program or reach another address.
export function gitArguments(url, target, { branch, protocol = "https" } = {}) {
  return [
    "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.symlinks=false", "-c", "protocol.allow=never", "-c", `protocol.${protocol}.allow=always`, "-c", "credential.helper=",
    "clone", "--quiet", "--depth", "1", "--single-branch", "--no-tags", "--no-recurse-submodules", "--template=", ...(branch ? ["--branch", branch] : []), "--", url, target
  ];
}

export function getCopy(url, options = {}) {
  const outer = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "vibeproof-"));
  fs.writeFileSync(path.join(outer, MARKER), `Temporary copy made by vibeproof. Safe to delete.\nRepository: ${/([^/]+\/[^/]+?)(?:\.git)?$/.exec(url)?.[1] ?? "unknown"}\n`);
  const target = path.join(outer, "repo");
  const env = { PATH: process.env.PATH, HOME: outer, SystemRoot: process.env.SystemRoot, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: os.devNull, GIT_LFS_SKIP_SMUDGE: "1", GIT_ASKPASS: "", HTTPS_PROXY: process.env.HTTPS_PROXY || process.env.https_proxy || "" };
  const run = spawnSync("git", gitArguments(url, target, options), { env, encoding: "utf8", timeout: 180_000 });
  if (run.status !== 0) {
    deleteCopy(outer);
    const reason = run.error?.code === "ENOENT" ? "git is not installed." : run.error?.code === "ETIMEDOUT" ? "It took longer than 3 minutes." : "The repository was not found, is private, or could not be reached.";
    throw new Error(`Could not copy the repository. ${reason} For a private one, open it on your computer and review that folder.`);
  }
  return target;
}

export function deleteCopy(folder) {
  let outer = fs.realpathSync(folder);
  if (path.basename(outer) === "repo") outer = path.dirname(outer);
  const ours = path.dirname(outer) === fs.realpathSync(os.tmpdir()) && /^vibeproof-[A-Za-z0-9]{6}$/.test(path.basename(outer)) && fs.existsSync(path.join(outer, MARKER));
  if (!ours) throw new Error("This folder was not made by vibeproof, so it was not deleted.");
  fs.rmSync(outer, { recursive: true, force: true });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url).pathname)) {
  const [action, value] = process.argv.slice(2);
  try {
    if (action === "get" && value) {
      const link = parseLink(value);
      console.log(getCopy(link.url, { branch: link.branch }));
    } else if (action === "delete" && value) {
      deleteCopy(value);
      console.log("The temporary copy is deleted.");
    } else throw new Error("Use: fetch-repo.mjs get <GitHub link>, or fetch-repo.mjs delete <folder>");
  } catch (error) {
    console.error(`vibeproof: ${error.message}`);
    process.exit(2);
  }
}
