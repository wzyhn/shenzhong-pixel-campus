# 校里校外像素校园工作台

本目录的像素校园播放器、素材适配器和编辑工作台共用 v1 校区清单。许可原图保持在本机获准目录。样品使用核验过的 B401 原版页面和独立导出的地标、原画全图与碰撞数据。合成校区故意与深中使用不同尺寸和重复的地标 ID，便于检查校区域隔离。

## 第一次用样例

在包含新版创作工具的工程目录中运行以下命令。需要 Node.js 22。本机合成校区自带校园主路、校门、图书馆、操场和一条漫步路线。

```powershell
npm ci --prefix web --ignore-scripts
node web/pixel-build.mjs
node scripts/pixel-campus.mjs init-example .build/pixel-author-example
node scripts/pixel-campus.mjs serve .build/pixel-author-example 4383
```

打开终端打印的 `/create`。可以直接试玩样例，也可以复制提示词给手头的 AI。用启动时打印的本机凭据进入工作台。保存新的校区草稿，点「预览草稿」再「进入草稿试玩」。样例校区独立保留。正式作品请用独立校区 ID 和短路径。

作者可让 AI 根据自己的草图先拟清单，再用工作台的「导入」核对改动。说明校区、年代、希望还原的地点、哪些路线可走和公开范围。只够做导览时可先做可点的平面图。缺少可靠脚点时先核对通行资料，再开放漫游。想新增已有配置无法表达的互动，可以在 GitHub 说明有关地点、触发条件、预期行为与失败处理。公开反馈中只贴可分享的材料。 [问题与贡献讨论](https://github.com/wzyhn/shenzhong-pixel-campus/issues)

## 导入获准的深中素材

```powershell
node web/pixel-build.mjs
node scripts/pixel-campus.mjs init .build/pixel-sample <获准导出目录> <获准浏览器版本HTML>
node scripts/pixel-campus.mjs serve .build/pixel-sample 4383
node --test web/pixel-store.test.mjs
```

如从早期样品升级，可对同一个数据目录重新执行 `init`。已核准的输入会重新生成运行时和人物模块，既有场景草稿和历史保留。输入仍需同时通过原始导出回执、原画全图和浏览器版本的校验。

已获准用于新校区的 PNG 可以通过以下命令登记。将返回的指纹、尺寸和署名填入校区清单，碰撞和可走路线继续单独制作。

```powershell
node scripts/pixel-campus.mjs import-art .build/pixel-sample <底图PNG> <来源与署名>
```

工作台使用启动时给出的本机凭据。同一终端也可设置随机的 `PIXEL_WORKBENCH_TOKEN`。服务只监听 `127.0.0.1`。保存草稿、发布和回退要求当前版本，重启后从指定数据目录恢复。只运行一个服务进程写入同一数据目录。另一个校区采用全新的唯一路径和 ID。在工作台「导入」可以生成空白模板或导出当前草稿。

可把 AI 辅助生成的校区清单批量登记为工作台草稿。客户端与工作台共用校区清单校验。全部文件校验后，工作台逐份写入并返回校区 ID 和版本。有单条冲突时，已保存的草稿仍保留。更新已有草稿时，使用工作台显示的当前版本。

```powershell
node scripts/pixel-import-drafts.mjs http://127.0.0.1:4383 <校区A.json> <校区B.json>
node scripts/pixel-import-drafts.mjs http://127.0.0.1:4383 <校区A.json> --revision 1
```

导入只保存草稿。工作台「发布与版本」显示已保存场景的来源许可状态及指纹。管理员在确认场景使用的底图、几何、校标、照片和署名范围后，维护数据目录中的私有 `source-reviews.json`。指纹可以在工作台复制，也可以从命令行取得。

```powershell
node scripts/pixel-campus.mjs source-fingerprint .build/pixel-sample <校区ID>
node scripts/pixel-campus.mjs source-fingerprint .build/pixel-sample <校区ID> <历史版本>
```

文件的 `schema` 为 `1`，`reviews` 为许可记录数组。每条记录填写命令输出的 `schoolId`、`campusId`、`fingerprint`，以及 `decision` 和 `reference`。`reference` 指向许可和署名的核验记录。使用 `approved` 开放该场景。将同一条记录改成 `withdrawn` 可撤回。导入的清单和工作台请求不能写入许可记录，文件也不进入网页或制品。改动场景后使用新的指纹，回退会按历史场景重新检查当前许可，并应用已永久撤下的要素。深中已验 B401 版本按原授权指纹继续生效，工作台合成校区可以本机试玩。

普通场景和素材读取以当前获准版本为准。工作台编辑图层时用现有凭据看素材，草稿试玩用绑定到本机端口、校区和保存版本的 30 分钟会话。改版后重新从工作台打开试玩。已导出的旧版本随部署替换，联网后浏览器按原有离线缓存撤回机制清理。

深中访问 `/c/shenzhong`，图书馆是 `/c/shenzhong/p/library`。保留主页 `#place=library` 兼容。合成校区访问 `/c/workbench-fixture`。位置、真实绑定、可站脚点分开维护。深中的校门、运动场、教学设施和景观按与 Compass 共用的地点 ID 对接。没有实地对应记录的地点仍可在像素校园浏览。

草稿可记录待核查的真实 POI。发布、回退和导出会按 Compass 已核验的学校、校区、像素地点、真实 POI 和位置精度检查绑定。每个入口或互动锚点登记一条记录，可共用一个真实地点。跨校区的共享地点也需要对应记录。已发布的旧版本若有关联错误，地点仍可浏览，关联入口会收起。补录真实绑定时以 Compass 的校区地点记录为依据，核验后更新 `web/pixel-compass-places.mjs`。工作台会显示来源、日期和版本。深中西南门目前以约略参考位置开放。

从同一 Compass 原生候选导出只读的地点资料，和公开场景一起发布。资料包含地点名称、精度、来源与候选已开放的栏目。资料与学校、校区和地点均匹配时，播放器才会加入对应的真实地图操作。小程序内的指南和说说打开该地点原有的栏目，写入继续由 Compass 账号权限和内容审核处理。

```powershell
node <Compass工程>/apps/miniprogram-compass/scripts/export-pixel-place-facts.mjs <已启用校园的候选项目> .build/place-facts.json
$env:PIXEL_COMPASS_PLACE_FACTS = (Resolve-Path .build/place-facts.json).Path
```

## 深中漫步

深中新建样品把西南门、文瑞苑、图书馆作为同一条路线。打开全图并选择「开始漫步」后才记录到访。屏内走到站点或明确点「前往」成功会记录，到站重复操作时沿用已有结果。可暂停再继续。完成后从全图拍纪念海报，普通拍照继续独立使用。

进度保存在浏览器，按当前访问身份和校区隔离。只续用位置和实际触发范围仍匹配的站点。访问草稿时使用单独存储。路线暂停或站点撤下后，仍可自由游览与普通取景。

已有数据目录保留自己的草稿、版本和开放状态。从「能力与路线」打开漫步能力、核对站点、保存并发布候选。可以为有安全脚点的地点设置互动范围。即使人物在半径内，隔墙也不会触发互动或计作到访。发布时会重新检查可走网络。首次导入的获准 B401 目录需同时包含回执校验的原画全图 `atlas.png` 与碰撞导出。

## 游览和双账号联调

按住画面左下的操作区，摇杆会出现在按下位置。推近走、推远跑，松手即停。双指捏合缩放，中途加入第二指也会停走。校园全图支持拖动和缩放。深中与通用校区共用这些操作。

从全图打开地点卡，关闭后恢复地图窗口、搜索、列表位置和键盘焦点。已登记安全脚点的地点可选「带路」，沿可走路线自己操作角色，走偏后会重新取路。「前往」经过确认才移动角色。拍照只取校园画面，保留画在场景内的人物、地名、对话和路线。关闭预览后回到原面板。二维码依据快门时实际取景附近的地点。

校园、地点和照片使用同一个底部分享面板，显示「发给好友」「朋友圈」「生成海报」。面板打开时确定分享的校园或地点。浏览器可分享或复制公开链接，朋友圈可保存带地点码的海报后发布。小程序内的好友及朋友圈入口交给 Compass 原生分享，海报继续在播放器生成。关闭面板返回原操作位置。

```powershell
node scripts/pixel-campus.mjs init-social-preview .build/pixel-sample
$env:PIXEL_SOCIAL_PREVIEW = '1'
node scripts/pixel-campus.mjs serve .build/pixel-sample 4383
```

用两个隔离的浏览器会话打开同一校区，从在线名单进入联调登录。两组凭据保存在指定数据目录的 `social-preview.json`，只留在本机。可以发「图书馆见」，另一端的公屏和聊天记录会收到；表情和位置共享分别控制。对方开启位置共享才可在全图中找到，并按可走路线前往。关闭共享后路线消失。跨校区应看不到该房间的消息和人物。

联调房只监听本机并使用固定测试文本，公开制品不含联调资料。正式社交由同源 `/pixel/social/<校区标识>` 提供，并依据当前校区的发布配置、微信账号会话和正式审核返回权限与消息状态。

## 发布和维护

本机验收后可导出指定校区的只读公开制品。输出包含公开快照、页面、播放器和逐文件 SHA-256 清单。工作台和特定合成校区不能随此制品公开。

```powershell
node scripts/pixel-campus.mjs export .build/pixel-sample .build/pixel-release-v1 shenzhou-changjiang-east-road
```

实际宿主需部署制品的 `web/` 和对应的 `pixel-nginx.inc`，并在 WebView 域名验证后配置小程序候选。生产版本配置、首次部署和回滚使用独立证据。

发布宿主用同一镜像保存静态文件、Nginx 配置和版本回执。打包命令逐一校验公开文件、Nginx 配置和已复核的制品清单指纹，并在私有工作台历史中复核各校区的对应版本及当前许可。镜像以非 root 用户监听 8080，配合只读文件系统与 `/tmp` 临时挂载运行。使用 Compass 地点资料导出时，导出与宿主打包使用同一份 `PIXEL_COMPASS_PLACE_FACTS` 文件，打包会从获准的历史和该文件重新生成公开地点关联并核对完整场景。

```powershell
node scripts/pack-pixel-host.mjs .build/pixel-release-v1 .build/pixel-host-v1 shenzhong <已复核的清单SHA256> .build/pixel-sample
docker build --build-arg NGINX_BASE=<经批准的Nginx镜像及摘要> -t <候选镜像名> .build/pixel-host-v1
```

宿主的 `/` 跳转到默认校区，`/.weconq-release.json` 返回制品和 Nginx 配置的 SHA256。记录前后两个镜像摘要。回退前用旧制品和当前工作台数据复核来源许可。通过后切回整个旧镜像并检查回执和地点直达页。若制品含公屏和同游代理，部署网络上的上游名必须指向对应的 Compass 实例。只读托管不开放工作台。

已启用小程序同账号入园的校区，回退宿主也要保留受保护入口和同源 `/pixel/account/verify`。可以在独立工作台副本中回退场景，再用现用入口、播放器和宿主配置封存。重新打开同一地点链接核对回执，检查回退后的校区能力。场景、首页入口、播放器和拍照脚本始终重新校验版本，避免同一秒生成且等长的文件错误命中旧缓存。

公开校园首次在线打开后会在后台下载并核验当前版本的场景。缓存完整时，断网也可从该校区或地点链接重新打开，继续单人游览和拍照。缓存保留 24 小时，账号和公屏请求走在线服务。联网发现公开校区撤回时清除旧场景，缓存缺失或过期时提示重新联网。

网页账号、公屏和同游都走 Compass。联调时把 `PIXEL_COMPASS_LOOPBACK` 指向本机 Compass 的 HTTP 端口，再启动工作台。对应场景的公屏与同游能力分别由已发布清单控制。公开制品的 `PIXEL_COMPASS_PRIVATE_UPSTREAM` 使用部署网络内经核验的 Compass 服务名和端口。站点容器与 Compass 接入同一 Docker 自定义网络，Nginx 使用内置 DNS，缓存上游地址五秒后按需重查。Compass 换容器期间，深中页面和原画继续可读。宿主只转发白名单路径，并保留校园域 Host 和浏览器会话。现有合成联调房单独运行。

### 深中正式原生入园宿主

导出前移除 `PIXEL_COMPASS_PRIVATE_UPSTREAM`，使用公屏和同游都已关闭的深中已核公开场景。打包加 `--compass-native-ingress`，并把 `PIXEL_COMPASS_TRUSTED_TLS_PROXIES` 设为本次实际 TLS 入口到宿主的对端 CIDR 列表，多个用逗号分隔。优先使用入口专用地址的 `/32` 或 `/128`。打包会拒绝缺少可信地址、包含开发代理或包含公开社交能力的制品。清单文件的 `compassNativeIngress.sha256` 固定该次代理配置，方便发行和回退比对。

正式代理默认使用 `shenzhong.wequer.cn`，也可在打包时用 `--compass-host=xlxw.cc` 固定新域。每份制品只对发行回执中的域名开放六条不带查询串的 `/pixel/account/` POST，操作为 `challenges`、`status`、`exchange`、`verify`、`cancel`、`logout`，上游固定为 `weconq-compass-api:8080`。启用账号前核对宿主域名、Compass API 注册和小程序业务域名一致。原生检查和审批由 Compass API 域接收。开发账号和社交沿用独立联调宿主。

TLS 入口须将它核到的实际连接地址写为 `X-Forwarded-For` 最右项，并用 HTTPS 转发策略保护站点。正式网页容器的 8080 只供入口网络访问。在 Compass 的 `SERVER_TRUSTED_PROXIES` 单独登记网页容器访问 API 时的对端。上线前从不同来源验收入口追加行为、限流归属及路径白名单，用预先封存的正式入园宿主回演整镜像回退。同一签发会话须在回退宿主成功核验。正式回执、证书和业务域独立记录。

### 深中独立网页登录

桌面扫码和手机微信链接默认关闭。宿主打包时分别附加 `--compass-desktop-qr` 和 `--compass-mobile-url-link`，后端分别用 `COMPASS_PIXEL_ACCOUNT_DESKTOP_QR_ENABLED` 和 `COMPASS_PIXEL_ACCOUNT_MOBILE_URL_LINK_ENABLED` 配套启用。每个渠道只放行自己的同源 GET，桌面 `/pixel/account/qr/:id` 返回 PNG，手机 `/pixel/account/open/:id` 返回 303。两条路径均要求小写 UUIDv4，沿用正式代理的 Host、客户端地址、缓存及重试限制。准入渠道列在发行回执的 `compassNativeIngress.browserAccountModes`。

独立网页按当前版本的发行回执提供当前设备的登录入口。点校园界面上的「登录」，电脑显示微信小程序码，手机显示「前往微信小程序」。扫码或跳转后回到原浏览器，核对小程序批准的账号，再点击「继续登录」。首次兑换使用原 verifier、操作编号和 HttpOnly Cookie 核验。刷新时仅用当前校区和 Cookie 恢复桌面或手机会话。退出同时绑定已核主体和登录申请，旧页面无法注销同账号的替代会话。在小程序 WebView 仍由原生准入自动接续。公屏关闭或网页离线都可继续看公开校园，离线按访客处理。

并行联调可以用 `PIXEL_PLAYER_BUILD_DIR` 指定独立的播放器构建目录。工作台与制品导出默认读取 `web/.build/pixel`。

- 每校保存一份草稿并维护公开版历史。公开接口读取发布后投影，无需凭据。来源内部字段、撤下的对象和未公开能力不进入公开投影。
- 深中素材仍由 B401 渲染。工作台可调整其标签、脚点、互动范围、绑定位与可见性，以及新增碰撞区。修改烘焙进原画的建筑或道路，需要新授权素材版本。通用校区可绘制点线面并在同一播放器直接试走。
- 像素保存会检查已发布路线和安全可达性。暂停路线可以独立发布并保留普通游览。永久撤回保留稳定 ID，后续回退不会恢复它。
- 本机服务用于样品及验收。公网使用正式工作台鉴权、校区授权和经验证的发布存储接入。运营公屏、第三方账号接续、素材授权变更、官方微信域名和分享码必须单独取证。
