# 在 Windows 服务器上部署 MinePage（小组共享开发）

面向场景：一台腾讯云轻量服务器（Windows Server 2022，2 核 2G，公网 `139.199.14.14`），
3 人小组共用一份数据做开发联调。

## 为什么是「集中部署」而不是「共享数据库」

MinePage 用的是 `node:sqlite`（Node 内置 SQLite），它是**嵌在进程里的本地文件库**：
没有独立服务端口，也没有客户端协议，所以不存在「在服务器上起一个数据库、三个人各自连上去」这种用法。

于是共享数据只有一种正确姿势：**让唯一一个进程去用它**。

```
开发机 A ─┐
开发机 B ─┼─ SSH 隧道 ─→ 服务器上的 node server.js ─→ C:\MinePage\data\minepage.db
开发机 C ─┘
```

- 代码走 git，**数据只保留服务器这一份**，不存在谁的数据覆盖谁
- 谁本地要调试，就把 `DB_FILE` 指到自己的临时库（见第 9 节），互不干扰

> 不要做的事：把 `data/minepage.db` 放到 Windows 共享盘 / NFS，让三个人的本地服务连同一个网络路径的文件。
> SQLite 的文件锁在网络文件系统上不可靠，并发写会直接写坏库。

## 已验证 / 待验证

这份文档里的命令分两类，别混着看：

**已在本机实测通过**（2026-10-05，Windows + Node 24.8.0）

| 验证项 | 实测结果 |
|---|---|
| 全新库冷启动 | `DB_FILE` 指向新文件时自动建库，打印「已创建默认管理员账号」 |
| `ADMIN_PASSWORD` 覆盖默认口令 | 打印出来的密码就是环境变量的值，不是 `123` |
| 默认监听地址 | `Get-NetTCPConnection` 显示 `LocalAddress=127.0.0.1`，**不是 `0.0.0.0`** |
| 全新库表结构 | 12 张表（users / sites / sessions / email_codes / site_files / likes / comments / favorites / follows / view_history / messages / mcp_tokens） |
| 端到端 | 登录 200 → 上传 201 → `/api/sites` 有记录 → `/api/discover` 能查到 → 访问站点 200 |
| 用户页沙箱 | 响应头 CSP 含 `sandbox`，**不含** `allow-same-origin`（符合 README 那条硬约束） |
| 重启持久化 | 用同一个库重启，站点仍在 |
| 管理员只种一次 | 库已有管理员时重启，不再打印种子信息（改过的密码不会被覆盖回去） |
| 多人库隔离 | 两个实例各连各的 `DB_FILE`：一个 `count=1`、另一个 `count=0`，各自独立的管理员 |
| 备份可用 | 停服后复制 `data\*.db*`，用副本起服务：数据完整、还能继续写入 |

**待上服务器验证**（本地 shell 不是管理员，做不了）

| 待验证项 | 为什么本地做不了 |
|---|---|
| 第 4 节 装 OpenSSH 服务端 | 需要管理员权限，且会在本机打开 22 端口 |
| 第 6 节 `ssh -L` 隧道 | 依赖第 4 节（本机没有 sshd）；命令写法已按官方文档核对，ssh 客户端本机已有 |
| 第 7 节 nssm 注册服务 | 需要管理员权限 |
| 腾讯云控制台防火墙 | 只能在控制台里配 |

第一次上服务器时，请按第 4、6、7 节逐条确认，有不一致的地方回来改这份文档。

## 0. 前置说明

| 项 | 值 |
|---|---|
| 服务器系统 | Windows Server 2022 |
| 公网 IP | `139.199.14.14` |
| 代码目录 | `C:\MinePage` |
| 监听地址 | `127.0.0.1:3000`（**不对公网开放**，靠 SSH 隧道访问） |
| 数据库文件 | `C:\MinePage\data\minepage.db`（已在 `.gitignore`） |

下面命令除第 6 节外，都在**服务器上**用管理员身份的 PowerShell 执行。

## 1. 装 Node.js

项目根 `package.json` 里写的是 `"node": ">=20"`，但代码用了 `node:sqlite`：

- 这个模块是 Node 较新版本才内置的，旧版本（含 20.x）根本没有
- 22.x 上还需要额外加 `--experimental-sqlite` 启动参数才行
- 实测 Node 24 不加任何参数即可直接用（只会打印一行 ExperimentalWarning，无害；`--experimental-sqlite` 仍被接受）

**所以直接装 Node 24 LTS，别装 20 / 22。**

```powershell
winget install OpenJS.NodeJS.LTS
# 装完重开一个 PowerShell 让 PATH 生效，然后确认：
node -v      # 期望 v24.x
npm -v
```

装不了 winget 就去 nodejs.org 下 Windows LTS 的 MSI 安装包。

## 2. 拉代码、装依赖

```powershell
cd C:\
git clone https://github.com/hujiyo/MinePage.git MinePage
cd C:\MinePage
npm install
```

> 国内服务器访问 GitHub 可能很慢或直接失败。可选做法：
> 在本地 clone 好之后打包上传，或者给 git 配代理（`git config --global http.proxy http://...`）。

## 3. 配环境变量

全部可配项见 `lib/config.js` 和 README 的「环境变量」表。部署时至少要关心这几个：

| 变量 | 部署时的值 | 说明 |
|---|---|---|
| `ADMIN_PASSWORD` | 换成强密码 | **首次启动前就要设好**，见下方提醒 |
| `ADMIN_USERNAME` / `ADMIN_EMAIL` | 按需 | 默认 `admin` / `admin@minepage.local` |
| `HOST` | 不设（默认 `127.0.0.1`） | 走 SSH 隧道，不需要监听公网 |
| `PORT` | 不设（默认 `3000`） | |
| `DB_FILE` | 不设（默认 `data/minepage.db`） | |
| `COOKIE_SECURE` | **不设** | 现在是 HTTP，设成 1 会导致登录 Cookie 发不出去 |
| `SMTP_HOST` 等 | 可选 | 不配则验证码打印到服务器控制台 |

> **`$env:X` 只在当前这个 PowerShell 窗口有效**，关掉窗口就没了。
> 正式部署时别用这种方式，要写进第 7 节的 nssm 服务配置（或系统环境变量）。

> **默认管理员只在「库里还没有管理员」时创建一次**（`lib/users.js` 的种子逻辑），
> 而且以后改过密码不会被覆盖回去。所以要在**第一次 `node server.js` 之前**设好 `ADMIN_PASSWORD`，
> 否则库里会留下 `admin` / `123` 这个默认口令。

## 4. 开 SSH 服务端，防火墙只留 22

【待上服务器验证】

```powershell
# 安装 OpenSSH 服务端
Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0

Start-Service sshd
Set-Service -Name sshd -StartupType Automatic

# 放行 22（Windows 防火墙）
New-NetFirewallRule -Name sshd -DisplayName 'OpenSSH Server (sshd)' `
  -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22
```

腾讯云控制台 → 轻量服务器 → **防火墙**：只保留 `22`。
建议把 `3389`（远程桌面）也限制成三人的出口 IP，`3000` **不要开**。

## 5. 试跑 + 验收清单

```powershell
cd C:\MinePage
$env:ADMIN_PASSWORD='换成强密码'
node server.js
```

期望输出（本机实测过）：

```
MinePage 跑起来了 → http://127.0.0.1:3000
┌──────────────────────────────────────────────┐
   已创建默认管理员账号（只在数据库为空时创建一次）
   用户名   <ADMIN_USERNAME>
   密码     <ADMIN_PASSWORD>      ← 是你设的环境变量的值，不是 123
   登录地址 http://127.0.0.1:3000/login
└──────────────────────────────────────────────┘
```

接着在服务器本机（远程桌面里）开浏览器按顺序点一遍，这几步本机都实测过：

1. `http://127.0.0.1:3000/login` → 用上面打印的账号密码登录，能进
2. `/upload` 传一个 html（名字如 `deploy-check`）→ 提示上传成功并给出地址
3. 打开 `http://127.0.0.1:3000/deploy-check/` → 能看到刚传的页面
4. **去 `/sites`（创作中心）看列表** → 有 `deploy-check`
   - ⚠️ 别用首页 `/` 验收：**首页卡片流目前还是前端写死的演示数据**（`public/app.js` 里的 `MP.SITES`），
     上传的站点不会出现在首页。真实数据看 `/sites` 页面或 `/api/discover` 接口
5. 确认服务只监听本机、没有暴露到公网：

```powershell
Get-NetTCPConnection -LocalPort 3000 -State Listen | Select-Object LocalAddress,LocalPort
# 期望：LocalAddress 是 127.0.0.1（不是 0.0.0.0）
```

顺带可以确认数据真的落库了（注意 `--%`，原因见第 11 节）：

```powershell
node --% -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('data/minepage.db');console.log('表数量: '+db.prepare('select name from sqlite_master').all().map(r=>r.name).filter(n=>!n.startsWith('idx_')&&!n.startsWith('sqlite_')).length);console.log(db.prepare('select id,name,owner_id,status from sites').all())"
```

期望：`表数量: 12`，以及站点记录里有你刚传的那条。

确认无误后 `Ctrl+C` 停掉，进入下一步做成常驻服务。

## 6. 每个人在自己电脑上建 SSH 隧道

【待上服务器验证】——下面命令在**各自开发的电脑**上执行，不是服务器上。

Windows 10 / 11 自带 ssh 客户端（本机确认过：`C:\WINDOWS\System32\OpenSSH\ssh.exe`），直接：

```powershell
ssh -L 3000:127.0.0.1:3000 Administrator@139.199.14.14
```

保持这个窗口开着，然后浏览器访问 **http://localhost:3000**。

- `-L` 的含义：把你本机 `localhost:3000` 的流量，通过这条 SSH 连接转发到服务器的 `127.0.0.1:3000`
- 三个人各自转发到自己电脑的 `3000`，互不冲突
- 想省事可以写进 `C:\Users\<你>\.ssh\config`：

```
Host minepage
    HostName 139.199.14.14
    User Administrator
    LocalForward 3000 127.0.0.1:3000
```

之后只要 `ssh minepage` 就能连上并建好隧道。

> 用 MCP 时：MCP 客户端也在你自己电脑上，走的是同一条隧道，
> 所以设置页给出的 `http://localhost:3000/mcp/...` 地址直接就能用，不需要改成公网 IP。

## 7. 做成 Windows 服务常驻

【待上服务器验证】不要靠一直开着远程桌面窗口跑 `node`。
用 `nssm` 把它注册成服务（[nssm.cc](https://nssm.cc/download) 下载后把 `nssm.exe` 放到 `C:\nssm\`）：

```powershell
$node = (Get-Command node).Source      # 例如 C:\Program Files\nodejs\node.exe

nssm install MinePage $node "C:\MinePage\server.js"
nssm set MinePage AppDirectory C:\MinePage
nssm set MinePage AppEnvironmentExtra ADMIN_PASSWORD=换成强密码
nssm set MinePage AppStdout C:\MinePage\data\server.log
nssm set MinePage AppStderr C:\MinePage\data\server.err.log
nssm set MinePage Start SERVICE_AUTO_START
nssm start MinePage
```

**不想装第三方工具**的替代方案：用「任务计划程序」建一个「计算机启动时」触发的任务，
操作里填 `node.exe`、参数 `server.js`、起始位置 `C:\MinePage`，并勾选「不管用户是否登录都要运行」。

## 8. 日常更新流程

服务器上：

```powershell
cd C:\MinePage
git pull
npm install            # 只在依赖有变化时需要
nssm restart MinePage
```

代码协作本身照旧：各自开 `<名字>/feat-xxx` 分支 → 推送 → PR → 合并到 `main`，服务器再从 `main` 拉。

## 9. 本地开发怎么隔离数据

【已实测】各自在本地跑服务调试时，别用默认库（那会造出一份和服务器不一样的数据，容易误判）：

```powershell
cd D:\path\to\MinePage
$env:DB_FILE='data/dev-你的名字.db'
$env:PORT='3001'        # 顺便避开和你本地其他项目/隧道端口的冲突
$env:ADMIN_PASSWORD='本地随便设一个'
node server.js
```

`data/` 整个目录都在 `.gitignore` 里，不会提交、也不会互相覆盖。

实测结论：每个新库都会**重新种一个管理员**（因为该库是空的），所以不同库之间连账号都是独立的——
这也正是「隔离」的含义，不是 bug。

## 10. 备份

【已实测】数据库是文件，备份就是复制文件——但要**先停服务**，否则要连 WAL 一起复制：

```powershell
nssm stop MinePage
Copy-Item C:\MinePage\data\minepage.db* C:\backup\ -Force   # 注意星号：含 -wal / -shm
nssm start MinePage
```

**为什么必须带 `*`**：SQLite 开着 WAL 模式时，最近的写入可能还在 `.db-wal` 里没合并进主文件。
只复制 `.db` 会丢掉这部分数据。实测中一个新库的 `-wal` 就有 50 KB 以上。

实测验证方式：停服 → 复制三个文件 → 用副本 `DB_FILE=<备份路径>` 起服务 → 数据完整且还能继续写入。

不停服务的话就用 SQLite 自己的在线备份：`VACUUM INTO 'C:\backup\minepage.db'`（需要写个小脚本调 `node:sqlite`）。

## 11. 常见问题

**`$env :DB_FILE= '...'` 报「意外的标记“:DB_FILE=”」**
`$env` 和 `:` 之间不能有空格。写成 `$env:DB_FILE = '...'`。

**`node --% -e "..."` 里的 `--%` 是干什么的**
PowerShell 5.1 会把单引号字符串里的双引号吞掉，直接写 `node -e 'require("node:sqlite")'`
会变成 `require(node:sqlite)` 并报语法错误。`--%` 表示「后面的参数原样传递，不做 PowerShell 解析」。
写内联 JS 时记住：`--%` + 外层双引号 + JS 字符串用单引号。更稳妥的做法是把脚本存成 `.mjs` 文件再 `node xxx.mjs`。

**`Error: listen EADDRINUSE: address already in use 127.0.0.1:3000`**
端口被占了（常见于上一次的服务没关干净，或本地同时跑了好几个实例）。排查并结束：

```powershell
Get-NetTCPConnection -LocalPort 3000 -State Listen | Select-Object OwningProcess
Stop-Process -Id <上面查到的 PID>
# 或者换个端口： $env:PORT='3001'; node server.js
```

**登录不上，提示账号或密码错误**
先看启动日志里打印的密码。如果你换了新窗口跑命令，之前设的 `ADMIN_PASSWORD` 不会继承，
新库会种一个默认的 `admin` / `123`。

**上传了页面，但首页看不到**
正常。首页卡片流目前用的是前端写死的演示数据，真实数据在 `/sites` 和 `/api/discover`。

**启动时那一大段 `ExperimentalWarning: SQLite ...`**
Node 对内置 SQLite 模块的提示，无害。

## 12. 注意事项

- **默认口令**：`admin` / `123` 只能存在于本地开发。共享前一定用 `ADMIN_PASSWORD` 覆盖
- **不要把 3000 暴露公网**：项目目前没有接口限流（README「还没做」里自己写了），
  登录 Cookie 在没有 HTTPS 时也没有 `Secure`，靠 SSH 隧道是当前最省心也最安全的做法
- **以后要上域名 + HTTPS** 时：前面加 Caddy / Nginx 反代，再设 `COOKIE_SECURE=1`
- **2 核 2G 只够跑这一个服务**，不要再在这台机器上装 PostgreSQL / MySQL
- 想让 3 人直接连公网 IP（不建隧道）也可以，但要 `HOST=0.0.0.0`，
  并在腾讯云防火墙 + Windows 防火墙里只放行三人的出口 IP。这条**未实测**（会临时把端口暴露到局域网），
  代码层面就是 `process.env.HOST ?? '127.0.0.1'`，改起来很简单
