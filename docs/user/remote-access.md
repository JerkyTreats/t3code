# Remote access

Keep the [host](./background-service.md) awake and reachable. Pair each device with its own one-time link. Treat links and codes as passwords. Use plain HTTP only on a trusted network.

## Pair over a LAN or private network

1. On desktop enable **Settings → Sharing & access → Network access** and restart. On a command-line host run `t3 serve --host <private-ip>` with the host’s LAN or tailnet address.
2. On the host run `t3 pair` using the running server’s data location. For a custom location pass `--base-dir`.
3. On the receiving device open **Settings → Environments → Add environment** and scan the QR code or paste the URL. In a browser open the direct pairing URL. [app.t3.codes](https://app.t3.codes) needs a reachable HTTPS endpoint.

After 30 days of inactivity, pair again. [Revoke a lost link](#manage-pairing-and-device-access) before issuing a replacement.

### Reach one machine several ways

In **Settings → Environments**, choose **Add route** for another address of a saved machine. Reorder routes to set your preference. Clients can learn LAN and Tailscale addresses from a paired host. Turn off **Network access** on untrusted networks because a LAN route can use plain HTTP.

### Tailscale HTTPS

Join both devices to a tailnet with [MagicDNS and HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates) enabled (on Linux, grant [operator permission](https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission)).

- **Desktop**: Enable **Settings → Sharing & access → Tailscale HTTPS**. In WSL-only mode, sign in to Tailscale on Windows and keep WSL localhost forwarding enabled.
- **CLI**: Run `t3 serve --tailscale-serve` or `t3 pair --tailscale` (use `--tailscale-serve-port` if 443 is taken; remove with `tailscale serve --https=443 --set-path=/ off`).

### Balance new threads across machines

On web and desktop with 2+ connected machines, enable **Settings → Environments → Load balancing** (per client) to auto-select a host for new threads in shared projects. Set each machine to **Prefer**, **Normal**, **Less often**, or **Manual only**.

## Desktop-managed SSH

Choose **Settings → Environments → Add environment → SSH** and enter a host or SSH alias. For two-factor sign-in on macOS or Linux enable SSH `ControlMaster` and connect from a terminal first.

Preinstall a compatible [Node.js version and exact-origin runtime](./install.md#requirements) and [providers](./install.md#providers) on the remote machine. Check the non-interactive shell with `ssh user@example.test 'sh -lc "node --version && t3 --version"'`. After an update, replace an incompatible runtime through the host’s [installation method](./updating.md#update-an-installed-command-line-runtime).

Removing the connection stops a server launched by that connection. A desktop with SSH access can pair again after session revocation.

## Browser on a remote environment

On desktop use **Servers** or **Forwarded ports** in the command palette to forward a remote port to localhost. On mobile long-press a localhost link or choose **Open on this device**. Turning off **Settings → Sharing & access → Preview tunnel** on the host disables both. Streamed tabs still work.

Choose **Take control** before typing in an agent’s tab and release it when the agent should continue. While you have control, copy and cut use your clipboard, file pickers open on your device and you can save completed downloads. On a phone, tap the preview’s corner dot and choose **Pop into separate window** for picture-in-picture.

### Browser host setup

The first streamed tab downloads about 120 MB of Chromium. On minimal Linux or Ubuntu 23.10+, run `sudo t3 browser setup` once to install libraries, fonts and the sandbox profile. Run T3 Code itself as a regular user.

## Link another environment

To let agents work across machines, open **Settings → Environments → Linked environments → Link** on the source. Select the target and access level. If prompted for a code, ask the target host operator to run `t3 auth pairing create`. Links are one-way unless you choose **Also link … back**. They don't chain and expire after 30 idle days.

The link and thread permissions both limit access. Below Full access, agents can modify only threads they start and skip project setup scripts. Prefer HTTPS or Tailscale. For a private LAN IP over plain HTTP, put the exact IP in `NO_PROXY` to keep credentials out of proxies. An encrypted link won't fall back to plain HTTP.

### Read a linked machine's threads

Open a remote thread link to follow it read-only. Choose **Connect to interact** for files or actions.

### Continue a thread on another machine

Update both machines. Finish or stop subagents. On an idle thread choose **Continue on another machine** from the menu (long-press on mobile), select the destination and confirm. Choose **Add project and move** to clone a missing project.

The original becomes read-only. Recent messages travel with the thread. Recreate scheduled tasks on the destination.

- **Git** needs a commit. A new worktree receives unpushed commits, edits and new files. Ignored files stay behind. Push first for transfers over 50 MB. An already checked-out branch gives you a detached checkout. A divergent destination branch can block the move.
- Commit and push submodule edits and changed Git LFS content first. Commit parent gitlink changes or avoid **Skip** on the destination. Stage LFS renames, copies and deletions. LFS files arrive as pointers and need Git LFS and a trusted endpoint. LFS inside submodules can't move.
- **Agent** folders allow 10,000 entries and 50 MiB. Ignored files, `.env` variants and `node_modules` stay behind. Links, nested repositories, special files and incompatible names can block transfer.
- Subagent threads stay behind. Check the report for leftover work and `t3code/moved/…` branches. If limited by the link, open the destination and choose **Make it a normal thread** to lift those restrictions.

## Manage pairing and device access

Select the host in **Settings → Sharing & access** to change network reachability. To use desktop as a remote client only, turn off **Settings → Environments → Local environment**.

Host operators can inspect and revoke pending ordinary pairings and active sessions.

```sh
t3 auth pairing list
t3 auth pairing revoke <pairing-id>
t3 auth session list
t3 auth session revoke <session-id>
```

Use `t3 pair --scope orchestration:read` for a narrower grant. Repeat `--scope` to select more permissions. These replace the defaults. Pair again to change an existing device’s permissions. A client with terminal access can run commands as the host user even with limited file permissions.

The external Admin portal manages browser and Electron devices enrolled through its one-time links. These grant standard permissions including access management. Operators can revoke an unused link, or disable or delete an enrolled device to disconnect it immediately. Enable a disabled device in the portal to restore eligibility.

To authorize the portal, a host operator issues a credential valid for up to seven days. Keep it in the portal’s server-side secret store.

```sh
t3 auth session issue --device-administrator --ttl 1h --token-only
```

## Guest links

Guest sharing requires T3 Connect, which this build omits. Direct pairing grants access to the environment and cannot restrict a guest to one thread.

## Mobile notifications

Push alerts and Live Activities require T3 Connect. With direct pairing, open the mobile app to check thread activity.
