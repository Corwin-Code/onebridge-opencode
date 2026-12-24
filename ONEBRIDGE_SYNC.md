# OneBridge OpenCode 同步与发布手册

仅在 `Corwin-Code/onebridge-opencode` 工作。这是 `anomalyco/opencode` 的 GitHub 公开原生 Fork，保留完整的基线历史，`upstream` 只读。初次导入原样保留 Fork 继承的稳定标签，`upstream-mirror` 和 `main` 从该标签建立，只有 `main` 包含 OneBridge 规范提交。命令按阶段分开执行。任何检查失败都停在当前阶段，不得强推、移动标签或跳过摘要校验。发布命令仅供获明确授权的发布负责人使用。

## 初始化记录（2026-12-24）

- 上游为 [anomalyco/opencode](https://github.com/anomalyco/opencode)，默认开发分支 `dev`。首次稳定基线为 [v2.6.7](https://github.com/anomalyco/opencode/releases/tag/v2.6.7)，提交 `e78283a2217c8c7501c5b45a4687ab1781f8e8c2`。不要把 `cli-rs-*-preview.*` 或开发分支头当作正式基线。
- 根目录 `package.json` 固定 Bun **1.4.4**，本次 `@opencode/sdk` 为 `2.6.7`。主 CLI 位于 [packages/cli](packages/cli/package.json)，[TypeScript 构建脚本](packages/cli/script/build.ts) 通过 `Bun.build` 的 `compile` 生成可执行文件。路线 A 先构建 Rune Web，再将其编入三端 CLI。独立的 Rust CLI 预览不参与这条路线。
- 初始化机器为 macOS arm64。已安装 Git 2.54.0、gh 2.97.0、Node 22.23.1（另有 24.19.0）、npm 10.9.8、Rust/Cargo 1.95.0。当前 PATH 未找到 Bun。上游 [安装动作](.github/actions/setup-bun/action.yml) 选 Node 24，原生依赖安装使用的 node-gyp 要求 Node ≥22。CI 采用 Node 24 和锁定的 Bun 版本。上游 `packages/cli-rs`、`packages/desktop` 分别指定 Rust 1.99.1，属于独立工程。初始化只盘点工具，不安装依赖。
- 本仓将原有 28 份工作流原样移至 `.github/upstream-workflows/`，保留源码供比对。仅 [OneBridge Sidecar](.github/workflows/onebridge-sidecar-release.yml) 位于自动执行目录。启用 Actions 前先合并本次 PR。在合并后续上游更新前，检查并移走新引入的工作流。镜像保留原始工作流，勿在镜像或其他上游来源分支打发布标签。

### 路线 A 的本地接入

`v2.6.7` 的 `opencode serve` 同时提供 API 和 Rune Web。独立的 `opencode web` 命令不在该基线中。上游 `/auth/connect/:code` 会由前端兑换并持久化配对凭据，托管模式使用独立的一次性握手。三个变量均默认为关闭状态，作用域仅限子进程。

| 变量 | 行为 |
|---|---|
| `OPENCODE_DISABLE_SHARE=1` | 每次加载配置都在最后强制 `share: disabled`，覆盖 `auto`。旧版和带 API 前缀的会话公开请求返回 403。此版 Rune 无原生会话分享按钮，升级时复查新入口及路径。此开关不限制用户工具或插件对外传输文件。 |
| `OPENCODE_EMBED_MODE=1` | 仅绑定回环地址。网页与 API 均要求有效 Cookie 或 Basic，仅握手例外。缺少凭据返回 401，省略浏览器的 Basic 挑战。保留原有 CSP 并通过 `frame-ancestors` 限制嵌入。Rune 读取无密钥的 HTML 标记，隐藏连接供应商、账户和订阅引导，保留模型选择与管理。 |
| `OPENCODE_EMBED_TOKEN` | 桌面进程每次启动随机生成至少 32 字节并以 base64url 编码，经子进程环境注入。仅在嵌入模式有效，未配置时只接受 Basic。服务读取后从环境移除，令牌仅能成功兑换一次。 |

桌面端为 Sidecar 分配独立数据目录，通过进程 API 启动。以下命令假定宿主已注入一次性令牌及模型配置。不要把凭据放入命令行、持久化配置、历史、日志或截图。

```bash
OPENCODE_EMBED_MODE=1 OPENCODE_DISABLE_SHARE=1 \
  opencode serve --hostname 127.0.0.1 --port 0 \
  --cors tauri://localhost --cors http://tauri.localhost --cors https://tauri.localhost
```

1. 读取子进程输出的回环地址。开发时另加 `--cors http://localhost:1420` 等明确父页面来源。仅接受本地 HTTP 回环来源或上述 Tauri 来源，支持 `http://localhost:*` 和 `http://127.0.0.1:*`，优先指定端口。不要使用全局通配符。
2. 用 `URL.searchParams.set("token", token)` 构造该地址下的 `/auth/embed`，作为 iframe 的首次地址。父页面应设置 `referrerpolicy="no-referrer"`，仅将预期的本地服务列入自身 `frame-src`。响应设置临时 HttpOnly Cookie，携带 `no-store` 和 `no-referrer`，302 到 `/`。不要持久化初始 URL。已完成握手的窗口直接加载 `/`。失去会话时重启 Sidecar 并轮换令牌。
3. 同站使用 `SameSite=Lax`。跨站 iframe 不发送 Lax Cookie，跨站请求改用 `SameSite=None; Secure; Partitioned`。上线前在目标 WebView 核对回环安全上下文和第三方 Cookie 策略。若宿主阻止此类 Cookie，使用宿主同站回环页面，不能关闭鉴权。Cookie 不按端口隔离，使用独立 WebView 数据存储，勿让该存储访问其他不受信任的本机服务。
4. 在干净目录验证禁分享、拒绝错误来源、令牌重放被拒、正常 API 读写及模型选择。关闭所有开关时应保留上游行为。

## 1. 检查远程和获取正式标签

新克隆先用 `git remote -v` 查看已有配置。只在没有 `upstream` 时执行一次 `git remote add upstream https://github.com/anomalyco/opencode.git`，再执行 `git remote set-url --push upstream no_push`、`git config --local remote.pushDefault origin` 和 `git config --local remote.upstream.tagOpt --no-tags`。原有地址不符时停止。核对无误后，在本克隆运行 `gh repo set-default Corwin-Code/onebridge-opencode`，通过 `gh repo set-default --view` 确认 GitHub CLI 的默认目标为本仓。避免将 `docs-local/` 放入公共文件树，在本地 `.git/info/exclude` 忽略该目录，并在提交前检查暂存区。下面各节共用同一个 Bash 会话，须在仓库根目录运行。

```bash
set -euo pipefail
repo=Corwin-Code/onebridge-opencode
source_repo=anomalyco/opencode
origin_url=https://github.com/Corwin-Code/onebridge-opencode.git
check_remotes() {
  test "$(git remote get-url --all origin)" = "$origin_url"
  test "$(git remote get-url --push --all origin)" = "$origin_url"
  test "$(git remote get-url --all upstream)" = https://github.com/anomalyco/opencode.git
  test "$(git remote get-url --push --all upstream)" = no_push
  test "$(gh api "repos/$repo" --jq '[.full_name=="Corwin-Code/onebridge-opencode", .visibility=="public", .fork, .parent.full_name=="anomalyco/opencode", .permissions.push]|all')" = true
}
check_remotes
test -z "$(git status --porcelain)"
test "$(git config --get remote.pushDefault)" = origin
test "$(git rev-parse --is-shallow-repository)" = false
git fetch --no-tags origin refs/heads/main:refs/remotes/origin/main \
  refs/heads/upstream-mirror:refs/remotes/origin/upstream-mirror
branch=$(gh api "repos/$source_repo" --jq .default_branch)
git check-ref-format --branch "$branch"
base=$(gh api "repos/$source_repo/releases/latest" --jq 'select(.draft==false and .prerelease==false) | .tag_name')
[[ "$base" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
git fetch --no-tags --no-recurse-submodules upstream \
  "refs/heads/$branch:refs/remotes/upstream/$branch" \
  "refs/tags/$base:refs/tags/$base"
pin=$(git rev-parse "refs/tags/$base^{commit}")
test "$pin" = "$(gh api "repos/$source_repo/commits/$base" --jq .sha)"
git show --no-patch --format='%H %s' "$pin"
gh release view "$base" --repo "$source_repo"
```

## 2. 仅快进纯镜像

先审查发布说明、源码和继承的工作流，再更新镜像。首次克隆如无本地镜像分支，可用 `git branch --track upstream-mirror origin/upstream-mirror` 建立。即使版本号递增，提交历史也可能分叉。上游 v2.6.6 和 v2.6.7 就是这种情况。遇到非祖先关系时原样保留镜像和主干，记录两端提交及共同祖先，交由维护者决定新的同步方案，禁止在镜像中创建合并提交。

```bash
old=$(git rev-parse origin/upstream-mirror)
git log -1 "$old"
git diff --stat "$old" "$pin"
git diff "$old" "$pin" -- .github package.json packages/cli/script bun.lock
if ! git merge-base --is-ancestor "$old" "$pin"; then
  git merge-base "$old" "$pin"
  echo "Stable tags diverged. Stop before updating the mirror." >&2
  exit 1
fi
test "$old" = "$(git rev-parse upstream-mirror)"
git switch upstream-mirror
git merge --ff-only "$pin"
test "$(git rev-parse HEAD)" = "$pin"
check_remotes
git push --atomic origin refs/heads/upstream-mirror "refs/tags/$base"
git ls-remote origin refs/heads/upstream-mirror "refs/tags/$base" "refs/tags/$base^{}"
```

## 3. 在独立分支集成

推荐合并以保留两边的祖先关系。只在本地未发布的补丁分支上使用变基，例如从旧集成点 `old_main` 创建过未发布的 `local_patch` 时，先在 `sync` 完成合并提交，再用 `git rebase --onto "$sync" "$old_main" "$local_patch"` 重放该批补丁，之后切回 `sync` 执行 `git merge --ff-only "$local_patch"`。不得对 `main`、镜像或已共享的分支执行变基。

```bash
sync="sync/opencode-$base"
git switch -c "$sync" origin/main
git merge --no-ff --no-commit upstream-mirror
git status --short
git diff --cached --stat
```

有冲突时逐个核对，尤其保留 `AGENTS.md` 的 OneBridge 规则及上游原文。只暂存已审查的文件。若无法确认结果，用 `git merge --abort` 退出。已包含该版本时无需新建空提交。

```bash
git diff --cached --check upstream-mirror
git commit -m "chore(onebridge): integrate upstream $base"
git merge-base --is-ancestor "$pin" HEAD
test -z "$(git status --porcelain)"
```

## 4. 在隔离目录验收候选提交

使用独立用户目录和干净的构建节点。只下载构建依赖，禁止挂载开发者密钥或调用真实模型。下列 Bash 命令从当前候选提交导出源码，适用于原生目标（Windows 使用 Git Bash）。需要 Node 24、Bun 1.4.4、PowerShell 7、rustup 和工作区指定的 Rust 工具链。

```bash
candidate=$(git rev-parse HEAD)
scratch=$(mktemp -d /tmp/onebridge-opencode-build.XXXXXXXX)
mkdir -p "$scratch/src" "$scratch/home" "$scratch/tmp"
git archive "$candidate" | tar -xf - -C "$scratch/src"
(
  cd "$scratch/src"
  export HOME="$scratch/home" TMPDIR="$scratch/tmp" HUSKY=0
  export TMP="$TMPDIR" TEMP="$TMPDIR" BUN_INSTALL_CACHE_DIR="$scratch/bun"
  export XDG_CONFIG_HOME="$HOME/config" XDG_DATA_HOME="$HOME/data" XDG_CACHE_HOME="$HOME/cache"
  export OPENCODE_DISABLE_MODELS_FETCH=1 OPENCODE_CHANNEL=onebridge OPENCODE_RUNE_BUILD_CHANNEL=stable
  export OPENCODE_VERSION="${base#v}-ob.1"
  test "$(bun --version)" = 1.4.4
  test "$(node -p "require('./package.json').version")" = "${base#v}"
  bun install --frozen-lockfile
  (
    cd packages/desktop
    rustup toolchain install
    rustup target add wasm32-unknown-unknown
    bindgen=$(grep -A1 '^name = "wasm-bindgen"$' Cargo.lock | sed -n 's/^version = "\(.*\)"/\1/p')
    cargo install wasm-bindgen-cli --version "=$bindgen" --locked
    OPENCODE_WEB_FAST=1 pwsh -NoProfile -File scripts/web.ps1 -NoServe
  )
  cd packages/cli
  bun run typecheck
  bun test --timeout 35000 test/onebridge.test.ts test/web-ui.test.ts test/serve-port.test.ts test/app-archive.test.ts test/env.test.ts
  bun run build --single --skip-install
  bun run script/service-smoke.ts
)
```

在仓库根目录执行下列检查，确认工作流仅剩 OneBridge 的发布入口，新增的上游工作流已隔离。若本仓尚未启用 Actions，提交本地检查结果供审查。保留上游祖先关系，使用合并提交集成，不重写历史。

```bash
check_remotes
test "$(git ls-files '.github/workflows/*')" = .github/workflows/onebridge-sidecar-release.yml
actionlint .github/workflows/onebridge-sidecar-release.yml
git diff --check upstream-mirror HEAD
git push -u origin "HEAD:refs/heads/$sync"
gh pr create --repo "$repo" --base main --head "$sync" \
  --title "chore(onebridge): integrate upstream $base" \
  --body-file "${reviewed_report:?set reviewed_report to the approved PR body file}"
```

## 5. 公开发版与回读

由维护者合并 PR 后开启 GitHub Actions。发布工作流仅在本 Fork 执行。它先生成一份 Rune Web，再用 Bun 1.4.4 在 macOS arm64、macOS x64 和 Windows x64 三台原生运行器上分别编译 CLI。每台执行版本、服务、首页、脚本及 Wasm 冒烟，全部通过后按最终字节生成 `manifest.json`。只有标签发布作业有写权限，使用当前仓库的 `GITHUB_TOKEN`，无需单独录入发布凭据。

手动预验收只上传工作流产物 `onebridge-sidecar`，即使改传 `dry_run=false` 也不会发布。测试版本以当前基线的 `-ob.1` 模拟，按运行编号和提交区分，不能替代正式 Release。

```bash
check_remotes
gh workflow run onebridge-sidecar-release.yml --repo "$repo" --ref main -f dry_run=true
gh run list --repo "$repo" --workflow onebridge-sidecar-release.yml --limit 5
```

以下只在获明确发版授权后执行。将 `base` 设为已核准的上游标签，同一基线再次交付时递增末位，禁止覆盖旧标签。

```bash
check_remotes
test -z "$(git status --porcelain)"
git fetch --no-tags origin refs/heads/main:refs/remotes/origin/main \
  refs/heads/upstream-mirror:refs/remotes/origin/upstream-mirror
git switch main
git merge --ff-only origin/main
commit=$(git rev-parse HEAD)
test "$commit" = "$(git rev-parse origin/main)"
test "$(git rev-parse "$base^{commit}")" = "$(git rev-parse origin/upstream-mirror)"
git merge-base --is-ancestor origin/upstream-mirror "$commit"
test "v$(node -p "require('./package.json').version")" = "$base"
test "$(git ls-files '.github/workflows/*')" = .github/workflows/onebridge-sidecar-release.yml
tag="${base}-ob.1"
test -z "$(git tag --list "$tag")"
remote_tags=$(git ls-remote --tags origin "refs/tags/$tag")
test -z "$remote_tags"
git tag "$tag"
git push origin "refs/tags/$tag"
gh run list --repo "$repo" --workflow onebridge-sidecar-release.yml --limit 5
```

从列表确认本次标签和运行编号，设置 `run_id`。发布后核对四份资产、名称、大小与摘要。在独立桌面端 PR 中锁定已验证版本。需要回退时重新使用上一份已验证的清单。

```bash
gh run watch "${run_id:?set run_id to the verified run}" --repo "$repo" --exit-status
gh release view "$tag" --repo "$repo" --json tagName,isDraft,assets
verify=$(mktemp -d /tmp/onebridge-opencode-verify.XXXXXXXX)
gh release download "$tag" --repo "$repo" --dir "$verify"
(
  cd "$verify"
  jq -e --arg v "$tag" --arg u "$base" --arg c "$commit" \
    '.version==$v and .upstreamTag==$u and .commit==$c and .webUiIncluded==true and (.assets|length)==3' manifest.json
  for target in aarch64-apple-darwin x86_64-apple-darwin x86_64-pc-windows-msvc; do
    file="opencode-$target"
    if [[ "$target" == *-msvc ]]; then file="$file.exe"; fi
    test -s "$file"
    test "$file" = "$(jq -er --arg k "$target" '.assets[$k].name' manifest.json)"
    test "$(wc -c < "$file")" -eq "$(jq -er --arg k "$target" '.assets[$k].size' manifest.json)"
    test "$(shasum -a 256 "$file" | awk '{print $1}')" = "$(jq -er --arg k "$target" '.assets[$k].sha256' manifest.json)"
  done
)
```
