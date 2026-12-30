# Upstream intake through 56dffb4388d

[Upstream](https://github.com/pingdotgg/t3code/commit/56dffb4388d79b129a3b9207732b217a96585138) adds 522 commits since the common ancestor with [fork main](https://github.com/JerkyTreats/t3code/commit/a51397ed485a8c673314ab1ef87955970f8b0f54). The rehearsal found 318 conflicting paths, including 200 under the excluded Nitro client. The [decision baseline](upstream-intake-20261230-baseline.json) identifies the owners, input blobs, conflict hunks and evidence for [fork isolation](../governance/fork_isolation_policy.md).

Both supported database histories append upstream migration 191 at fork identity 215. Older builds require a matching pre-upgrade database. [Persistence compatibility](../fork/persistence-compatibility.md) defines the journal checks.

[Phased delivery](../.codex/skills/phased-program-delivery/SKILL.md) and [vertical delivery](../.codex/skills/solo-vertical-delivery/SKILL.md) govern integration.

## Commit effect

If applied, this commit integrates upstream T3 Code through 56dffb4388d, adds the subagent lookup index at migration 215 and preserves fork control of device enrollment, repository operations and desktop updates.
