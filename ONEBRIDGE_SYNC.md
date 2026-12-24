# OneBridge OpenCode 同步与发布手册

仅在 `Corwin-Code/onebridge-opencode` 工作。这是 `anomalyco/opencode` 的 GitHub 公开原生 Fork，保留完整的基线历史，`upstream` 只读。初次导入原样保留 Fork 继承的稳定标签，`upstream-mirror` 和 `main` 从该标签建立，只有 `main` 包含 OneBridge 规范提交。命令按阶段分开执行。任何检查失败都停在当前阶段，不得强推、移动标签或跳过签名与摘要校验。发布命令仅供获明确授权的发布负责人使用。

## 初始化记录（2026-12-24）

- 上游为 [anomalyco/opencode](https://github.com/anomalyco/opencode)，默认开发分支 `dev`。首次稳定基线为 [v2.6.7](https://github.com/anomalyco/opencode/releases/tag/v2.6.7)，提交 `e78283a2217c8c7501c5b45a4687ab1781f8e8c2`。不要把 `cli-rs-*-preview.*` 或开发分支头当作正式基线。
- 根目录 `package.json` 固定 Bun **1.4.4**，本次 `@opencode/sdk` 为 `2.6.7`。主 CLI 位于 [packages/cli](packages/cli/package.json)，[TypeScript 构建脚本](packages/cli/script/build.ts) 通过 `Bun.build` 的 `compile` 生成可执行文件。使用 `--skip-web-ui` 构建无界面的 Sidecar，跳过 Rune Web。上游还提供单独的 Node 构建与 Rust CLI 预览，均不参与此路线。
- 初始化机器为 macOS arm64。已安装 Git 2.54.0、gh 2.97.0、Node 22.23.1（另有 24.19.0）、npm 10.9.8、Rust/Cargo 1.95.0。当前 PATH 未找到 Bun。上游 [安装动作](.github/actions/setup-bun/action.yml) 选 Node 24，原生依赖安装使用的 node-gyp 要求 Node ≥22。CI 采用 Node 24 和锁定的 Bun 版本。上游 `packages/cli-rs`、`packages/desktop` 分别指定 Rust 1.99.1，属于独立工程。初始化只盘点工具，不安装依赖。
- 初始导入时关闭了本仓 GitHub Actions。启用之前先隔离继承的部署、机器人和发布任务，核对权限，落地仅从本源码仓的规定标签触发、在独立私有环境构建及分发的 Sidecar 工作流。上游自带的 Release 流程不能代替它。

### 禁分享能力的现状

在 `v2.6.7` 执行 `git grep -n OPENCODE_DISABLE_SHARE v2.6.7` 只能找到 `turbo.json` 的环境变量声明。[配置定义](packages/schema/src/config.ts) 接受 `share: "disabled"`，但这不证明 CLI 已将环境变量映射到该设置。交付前需在独立 PR 中确认或补齐运行时行为，并用隔离用例验证禁用时不会公开任何会话。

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

先审查锁文件、安装钩子和构建脚本。在与目标架构匹配的干净 runner 或隔离环境执行，每个目标运行一次。示例使用 Bash（Windows 使用 Git Bash）。只允许下载构建依赖，使用合成输入，禁止挂载开发者凭据、工作会话和生产配置。上游构建可能下载 ripgrep 等平台资源。

| `OPENCODE_TARGET` | 构建输出（相对 `packages/cli/dist/`） | 最终交付名 |
|---|---|---|
| `darwin-arm64` | `cli-darwin-arm64/bin/opencode` | `opencode-aarch64-apple-darwin` |
| `darwin-x64` | `cli-darwin-x64/bin/opencode` | `opencode-x86_64-apple-darwin` |
| `windows-x64` | `cli-windows-x64/bin/opencode.exe` | `opencode-x86_64-pc-windows-msvc.exe` |

```bash
candidate=$(git rev-parse HEAD)
sdk=$(git show "$candidate:packages/sdk/package.json" | jq -er .version)
tag="${base}-ob.1"  # 同一上游基线再次发布时递增末位
scratch=$(mktemp -d /tmp/onebridge-opencode-build.XXXXXXXX)
mkdir -p "$scratch/src" "$scratch/home" "$scratch/tmp"
git archive "$candidate" | tar -xf - -C "$scratch/src"
(
  cd "$scratch/src"
  export HOME="$scratch/home" TMPDIR="$scratch/tmp" HUSKY=0
  export TEMP="$TMPDIR" TMP="$TMPDIR"
  export XDG_CONFIG_HOME="$HOME/config" XDG_DATA_HOME="$HOME/data" XDG_CACHE_HOME="$HOME/cache"
  export BUN_INSTALL_CACHE_DIR="$scratch/bun-cache" OPENCODE_DISABLE_SHARE=1
  export OPENCODE_VERSION="${tag#v}" OPENCODE_CHANNEL=onebridge
  test "bun@$(bun --version)" = "$(jq -r .packageManager package.json)"
  node -v
  target=$(bun -e 'console.log((process.platform === "win32" ? "windows" : process.platform) + "-" + process.arch)')
  case "$target" in
    darwin-arm64) asset=opencode-aarch64-apple-darwin ;;
    darwin-x64) asset=opencode-x86_64-apple-darwin ;;
    windows-x64) asset=opencode-x86_64-pc-windows-msvc.exe ;;
    *) echo "Unexpected platform: $target" >&2; exit 1 ;;
  esac
  bun install --frozen-lockfile
  cd packages/cli
  bun run typecheck:tsc
  bun test test/serve-port.test.ts test/app-archive.test.ts
  OPENCODE_TARGET="$target" bun run build --skip-web-ui --skip-install
  exe=opencode
  if [ "$target" = windows-x64 ]; then exe=opencode.exe; fi
  cp "dist/cli-$target/bin/$exe" "$scratch/$asset"
  "$scratch/$asset" --version | grep -F "$OPENCODE_VERSION"
  "$scratch/$asset" serve --help
)
printf '%s\n' "$candidate" "$sdk" "$scratch"
```

在对应平台核对架构、版本、启动与退出，验证仅回环监听、认证、SDK 兼容性及禁分享行为。不要从根目录运行 `bun test`。检查 `OPENCODE_DISABLE_SHARE` 的运行时路径与负向用例，缺少证据时在 PR 里注明，不能把透传变量视为已验证的保护措施。

```bash
check_remotes
git diff --check upstream-mirror HEAD
git push -u origin "HEAD:refs/heads/$sync"
gh pr create --repo "$repo" --base main --head "$sync" \
  --title "chore(onebridge): integrate upstream $base" --body-file "${reviewed_report:?set reviewed_report to the approved PR body file}"
gh pr checks --repo "$repo" "$sync" --watch
```

`reviewed_report` 指向已审查的脱敏报告，包含基线、冲突处理、三端测试、私有补丁和回退点。合并须经审查，优先使用保留历史的 merge commit。后续需要回退时从主干创建修复分支，提交 revert PR，桌面端回锁上一份已验证的清单。禁止改写历史或覆盖旧版本。

## 5. 私有发版与回读

仅在私有发布环境和专用工作流就绪、发布授权到位后运行本节。公开的 `origin` 只接收源码和标签。在公开仓创建 Release 或上传 Actions Artifact 都不能保护私有产物。以下以获批的独立私有 GitHub 发布仓为例，`release_repo` 由发布负责人指定，禁止指向本公开仓。初始化不创建发布仓或工作流。仅允许推送形如 `v2.6.7-ob.1` 的新标签触发私有发布。私有工作流须验证事件来源、完整标签格式、源提交和交付仓私有可见性，在源码标签对应的准确提交上重跑三端构建与验收。不得靠上游 `v*`、普通分支推送或手动预览发布。

```bash
check_remotes
check_delivery() {
  [[ "${release_repo:?set the approved private owner/repo}" =~ ^[[:alnum:]_.-]+/[[:alnum:]_.-]+$ ]] || exit 1
  test "$release_repo" != "$repo"
  test "$(gh api "repos/$release_repo" --jq '[.private, .permissions.pull]|all')" = true
}
check_delivery
test -z "$(git status --porcelain)"
git fetch --no-tags origin refs/heads/main:refs/remotes/origin/main \
  refs/heads/upstream-mirror:refs/remotes/origin/upstream-mirror
git switch main
git merge --ff-only origin/main
commit=$(git rev-parse HEAD)
test "$commit" = "$(git rev-parse origin/main)"
test "$pin" = "$(git rev-parse origin/upstream-mirror)"
git merge-base --is-ancestor "$pin" "$commit"
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+-ob\.[1-9][0-9]*$ ]] || exit 1
test "${tag%-ob.*}" = "$base"
test "$(git show "$commit:package.json" | jq -er .version)" = "${base#v}"
test -z "$(git tag --list "$tag")"
remote_tags=$(git ls-remote --tags origin "refs/tags/$tag")
test -z "$remote_tags"
git tag -a "$tag" "$commit" -m "OneBridge Sidecar $tag"
git push origin "refs/tags/$tag"
test "$(gh api "repos/$repo/commits/$tag" --jq .sha)" = "$commit"
gh run list --repo "$release_repo" --limit 10
```

确认命中专用标签工作流后，将其运行编号赋给 `run_id`。在干净的 macOS 验收环境回读所有私有资产，按最终文件逐个复算 SHA-256。清单中的 `version` 含前导 `v`，CLI 内嵌的版本值不含该字符。

```bash
check_delivery
gh run watch "${run_id:?set run_id to the verified run}" --repo "$release_repo" --exit-status
gh release view "$tag" --repo "$release_repo" --json tagName,isDraft,assets
verify=$(mktemp -d /tmp/onebridge-opencode-verify.XXXXXXXX)
gh release download "$tag" --repo "$release_repo" --dir "$verify"
sdk=$(git show "$commit:packages/sdk/package.json" | jq -er .version)
(
  cd "$verify"
  jq -e --arg v "$tag" --arg c "$commit" --arg s "$sdk" \
    '.version==$v and .commit==$c and .sdkVersion==$s and (.sha256 | length)==3' manifest.json
  for file in opencode-aarch64-apple-darwin opencode-x86_64-apple-darwin opencode-x86_64-pc-windows-msvc.exe; do
    test -s "$file"
    expected=$(jq -er --arg name "$file" '.sha256[$name]' manifest.json)
    [[ "$expected" =~ ^[a-f0-9]{64}$ ]] || exit 1
    test "$expected" = "$(shasum -a 256 "$file" | awk '{print $1}')"
  done
)
```

确认标签提交、清单与实际下载内容一致后才能在桌面仓单独提 PR 更新锁定版本。不得将私有仓下载凭据嵌入客户端。
