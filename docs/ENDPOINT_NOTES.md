# Endpoint notes (2026-12-21 session)

This catalog records endpoints discovered or used while completing the
2026 fall TIS teaching evaluation and the ehall 书院教育 (syjy) course
registration / assignment upload flows. It is generated from
`data/endpoint-notes/endpoints.json`; edit the inbox seed and re-run
`node scripts/merge-endpoint-notes.mjs` (idempotent, deduped by id and
service+method+origin+path).

## ehall-fileapi

### `ehall.fileApiUploadBigFile` — eHall 文件上传（大文件）

- Endpoint: `POST https://sims-wechat.sustech.edu.cn/fileApi/uploadBigFile`
- Auth: ehall 会话 cookie（跨域调用时带上；浏览器直接 multipart）
- Purpose: 上传作业附件，返回可供 ZYFJ 保存的相对 URL。
- Request: `multipart/form-data: filename=<目标文件名>&file=<二进制文件>`
- Response: `{status:0, message:'文件上传成功', content:{url:'static.xh.sustech.edu.cn/group2/M00/.../....docx'}}`
- Fields:
  - `filename`: 服务端保存名；syjy 前端约定为 学号+课程名+.ext（如 12210000思想道德与法治实践课.docx）
  - `file`: 文件二进制
- Notes:
  - content.url 无协议前缀；保存 ZYFJ 时按原样使用。
  - 2026-12-21 实测上传 87KB docx 成功。

## ehall-portal

### `ehall.appBizInfo` — eHall 应用部署信息

- Endpoint: `GET https://ehall.sustech.edu.cn/jsonp/appBizInfo.json`
- Auth: ehall CAS 会话
- Purpose: 由 appId 解析 appShortName、deployPrefix 与 PC 入口地址。
- Request: `query: appId=<id>`
- Response: `{result:{...}}`
- Fields:
  - `result.appName`: 应用名称
  - `result.appShortName`: 应用短名（syjy/qjgl/xgxptxt 等）
  - `result.deployPrefix`: 部署前缀（如 https://ehall.sustech.edu.cn/xgxsfw）
  - `result.pcOpenUrl`: PC 入口 URL（含 *default/index.do）
- Notes:
  - 书院教育 -> appShortName=syjy, deployPrefix=https://ehall.sustech.edu.cn/xgxsfw。

### `ehall.serviceCenterData` — eHall 应用中心搜索

- Endpoint: `GET https://ehall.sustech.edu.cn/jsonp/serviceCenterData.json`
- Auth: ehall CAS 会话（cookie）
- Purpose: 按名称搜索 eHall 应用，拿到 appId/appName；也可枚举可访问应用。
- Request: `query: containLabels=true&searchKey=<关键字>（留空返回全部）`
- Response: `{searchResult:[...]}`
- Fields:
  - `searchResult[].appId`: 应用 id，供 appBizInfo.json?appId= 查询
  - `searchResult[].appName`: 应用名称（如 书院教育）
  - `searchResult[].description`: 应用简介
  - `searchResult[].categoryList[].categoryName`: 应用分类
- Notes:
  - 2026-12-21 查书院教育: appId=5423397545394834, appShortName=syjy。

## ehall-syjy

### `ehall.syjyCodeDictionary` — syjy 数据字典查询

- Endpoint: `POST https://ehall.sustech.edu.cn/xgxsfw/code/{dictId}.do`
- Auth: ehall CAS 会话
- Purpose: 读取字典树（课程类型 KCLX、班级 BJ 等）的 id/name。
- Request: `form 为空或按需条件；dictId 来自 moduleMeta 的控件 codeId/dictId`
- Response: `{datas:{code:{rows:[...]}}, code:'0'}`
- Fields:
  - `datas.code.rows[].id`: 字典值（提交时使用）
  - `datas.code.rows[].name`: 字典显示名
  - `datas.code.rows[].pId`: 父级 id
  - `datas.code.rows[].isParent`: 是否父节点
- Notes:
  - 观察: KCLX 字典 10=思想道德与法治实践课；BJ 字典 150020=示例书院、1500202629=示例班级。字典在当前学年配置下有效，使用前尽量重查。

### `ehall.syjyConfigJs` — syjy 前端 config.js

- Endpoint: `GET https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/*default/config.js`
- Auth: ehall CAS 会话
- Purpose: 发现 syjy 模块列表、SERVER_CONFIG_API 与角色 id。
- Request: `无 body；路径中的 *default 保持字面量`
- Response: `JavaScript define({...})`
- Fields:
  - `MODULES[].route`: 模块名
  - `SERVER_CONFIG_API`: 应用配置 API（getAppConfig/syjy-5423397545394834.do）
  - `role ids`: 如 20150808183545465
- Notes:
  - SERVER_CONFIG_API 以 WIS_CONFIG.APPNAME-APPID 形式拼接。

### `ehall.syjyKcbmEligibility` — 同类课程已通过判断

- Endpoint: `POST https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/modules/kcbm/pdxssfyjtgtlxkh.do`
- Auth: ehall CAS 会话 + syjy 角色
- Purpose: 报名前判断学生是否已通过同类课程（KCLX）。
- Request: `form: KCLX=<课程类型字典值，如 10>`
- Response: `{datas:{pdxssfyjtgtlxkh:{totalSize,rows}}, code:'0'}`
- Fields:
  - `datas.pdxssfyjtgtlxkh.rows`: 命中的已通过记录（空数组表示未通过同类课程）
- Notes:
  - 2026-12-21 KCLX=10 返回空数组，表示可报名。

### `ehall.syjyKcbmList` — 课程报名立项列表（kcbm）

- Endpoint: `POST https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/modules/kcbm/kcbm.do`
- Auth: ehall CAS 会话 + syjy 本科生组角色
- Purpose: 列出可报名的课程立项（如 思想道德与法治实践课）。
- Request: `form: pageSize=100&pageNumber=1&querySetting=[]`
- Response: `{datas:{kcbm:{totalSize,pageNumber,pageSize,rows}}, code:'0'}`
- Fields:
  - `datas.kcbm.totalSize`: 总行数；2026-12-21 对 12210000 返回 0（未对当前账号开放/无记录）
  - `datas.kcbm.rows[].WID`: 课程立项 WID（即 KCLXID，用于报名/名额查询）
  - `datas.kcbm.rows[].KCLXMC`: 立项课程名称
  - `datas.kcbm.rows[].XN/XQ`: 学年/学期
  - `datas.kcbm.rows[].KCLX/KCLX_DISPLAY`: 课程类型字典值/显示（10=思想道德与法治实践课）
  - `datas.kcbm.rows[].BMKSSJ/BMJSSJ`: 报名开始/结束时间
  - `datas.kcbm.rows[].SYBMRS/ZDBMRS`: 剩余报名人数/最大报名人数
  - `datas.kcbm.rows[].SFXYBMCL`: 是否需要报名材料（1 需要，2 不需要）
  - `datas.kcbm.rows[].KKSJ`: 开课时间
- Notes:
  - 可用 emap querySetting 做服务端筛选；行受当前角色/年份/书院权限过滤。列表为空时可从 KCBM_QUERY 按同名 KCLXID 反查立项 id。

### `ehall.syjyKcbmQuery` — 报名记录查询（kcbm 原始表）

- Endpoint: `POST https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/modules/kcbm/T_XG_NKD_SYJY_KCBM_QUERY.do`
- Auth: ehall CAS 会话 + syjy 角色
- Purpose: 查询报名记录（含历史记录），用于确认审核状态或反查 KCLXID。
- Request: `form: pageSize&pageNumber&querySetting=<JSON数组>；例:[{"name":"XSID","value":"12210000","linkOpt":"AND","builder":"equal"}]`
- Response: `{datas:{T_XG_NKD_SYJY_KCBM_QUERY:{totalSize,pageSize,rows}}, code:'0'}`
- Fields:
  - `querySetting[].name`: 字段名（XSID/KCLXID/XN/KCLX/KCLXMC/BJ/BMSJ 等）
  - `querySetting[].value`: 匹配值；日期格式 YYYY-MM-DD HH:mm:ss
  - `querySetting[].builder`: equal / include / more（其他 builder 返回 Not found object）
  - `rows[].WID`: 报名记录 WID
  - `rows[].XSID`: 学号
  - `rows[].KCLXID`: 课程立项 WID
  - `rows[].BMZT/BMZT_DISPLAY`: 报名审核状态: 1=待确认, 3=已通过
  - `rows[].BMSJ/BMSHSJ`: 报名时间/审核时间
  - `rows[].BMWTGYY`: 未通过原因
  - `rows[].SJLX/SJLX_DISPLAY`: 实践类型 1=校内实践/2=校外实践
  - `rows[].SJTS/SJTS_DISPLAY`: 实践天数
  - `rows[].XNSJNR/XNSJNR_DISPLAY`: 校内实践内容字典值/显示（3=校园活动）
  - `rows[].XWSJNR/XWSJNR_DISPLAY`: 校外实践内容字典值/显示
  - `rows[].SJNRMS`: 实践内容描述
  - `rows[].BMCL`: 报名材料 URL（SFXYBMCL=2 时为 null）
  - `rows[].BZ`: 备注
- Notes:
  - 无 querySetting 或 pageSize 时返回 totalSize:-1/空行；pageSize=50 时 2026 年历史记录约 6304 条。
  - 2026-12-21 用 XSID=12210000 + KCLXID=3f7c2dab8d374f47a609c57d537647e5 查得 1 条待确认报名。
  - 全量查询会返回他人学号（该端点未按当前用户过滤），调用方必须立刻按 XSID 本地过滤，避免展示/记录他人信息。

### `ehall.syjyKcbmSaveQrbm` — 提交课程报名（确认报名）

- Endpoint: `POST https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/modules/kcbm/T_XG_NKD_SYJY_KCBM_SAVE_QRBM.do`
- Auth: ehall CAS 会话 + syjy 角色
- Purpose: 为当前学生创建/保存一条课程立项报名记录（进入辅导员待确认）。
- Request: `form: WID(uuid)&KCLXID&XSID&SJLX&SJTS&XNSJNR&SJNRMS&BMZT&BMSJ`
- Response: `{datas:{T_XG_NKD_SYJY_KCBM_SAVE_QRBM:1}, code:'0'}`
- Fields:
  - `WID`: 新报名记录 UUID；每次新生成，避免覆盖已有报名
  - `KCLXID`: 课程立项 WID（来自 kcbm 列表或 KCBM_QUERY 记录）
  - `XSID`: 学号（服务端通常也会用会话绑定）
  - `SJLX`: 1 校内实践/2 校外实践
  - `SJTS`: 实践天数（字符串）
  - `XNSJNR`: 校内实践内容字典值（3=校园活动）
  - `XWSJNR`: 校外实践内容字典值（可空）
  - `SJNRMS`: 实践内容描述（自由文本）
  - `BZ`: 备注（可空）
  - `BMZT`: 创建时报 1（待确认）；审核通过后变为 3
  - `BMSJ`: 报名时间 YYYY-MM-DD HH:mm:ss
- Notes:
  - 提交后必须再查 KCBM_QUERY 确认 BMZT_DISPLAY；只有辅导员审核通过（BMZT=3）后作业提交模块才出现该课程。
  - 2026-12-21 12210000 提交 KCLXID=3f7c2dab8d374f47a609c57d537647e5 后 BMZT=1（待确认）。

### `ehall.syjyKcbmSeats` — 课程立项剩余名额

- Endpoint: `POST https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/modules/kcbm/sybmrs.do`
- Auth: ehall CAS 会话 + syjy 角色
- Purpose: 按课程立项 WID 查询剩余报名人数。
- Request: `form: WID=<KCLXID>`
- Response: `{datas:{sybmrs:{rows:[{WID,SYBMRS}]}}, code:'0'}`
- Fields:
  - `datas.sybmrs.rows[].WID`: 课程立项 WID
  - `datas.sybmrs.rows[].SYBMRS`: 剩余报名人数
- Notes:
  - 2026-12-21 对 KCLXID=3f7c2dab8d374f47a609c57d537647e5 返回 SYBMRS=167。

### `ehall.syjyModuleJs` — syjy 模块脚本

- Endpoint: `GET https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/modules/{moduleName}/{moduleName}.js`
- Auth: ehall CAS 会话
- Purpose: 读取模块前端调用逻辑、请求路径、表单字段与 action 名称。
- Request: `moduleName: kcbm / zytj / zl / kclx / ...`
- Response: `前端 JS（含 T_XG_NKD_SYJY_* 端点名）`
- Notes:
  - kcbm.js 课程报名；zytj.js 作业提交；zl.js 资料；kclx.js 课程立项。

### `ehall.syjyModuleMeta` — syjy 页面模型元数据

- Endpoint: `GET https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/modules/{moduleName}.do?*json=1`
- Auth: ehall CAS 会话 + 对应模块角色
- Purpose: 获取 emap 数据表/表单的模型名、字段名、caption 与控件定义。
- Request: `query: *json=1（必须是 URL query，不可放 form body）`
- Response: `{models:[...], params:{...}}`
- Fields:
  - `models[].name`: 模型/动作名（kcbm、T_XG_NKD_SYJY_KCBM_QUERY 等）
  - `models[].url`: form.do / grid.do 等相对路径
  - `models[].controls[].name`: 字段名
  - `models[].controls[].caption`: 字段中文名（字段含义权威来源）
  - `models[].controls[].required`: 是否必填
  - `models[].controls[].hidden`: 是否隐藏
  - `models[].controls[].defaultValue`: 默认值
- Notes:
  - ?*json=1 放 form body 时会返回数据表而不是元数据。

### `ehall.syjyProfileQuery` — 学籍基本信息查询

- Endpoint: `POST https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/modules/kcbm/V_XG_NKD_XSJBXX_QUERY.do`
- Auth: ehall CAS 会话 + syjy 角色
- Purpose: 按学号读取书院/班级/联系方式等扩展学籍字段。
- Request: `form: pageSize&pageNumber&querySetting=[{"name":"XSBH","value":"12210000","linkOpt":"AND","builder":"equal"}]`
- Response: `{datas:{V_XG_NKD_XSJBXX_QUERY:{rows:[...]}}, code:'0'}`
- Fields:
  - `rows[].XH`: 学号
  - `rows[].XM`: 姓名
  - `rows[].BJMC`: 班级名称（如 示例班级）
  - `rows[].DWJC`: 书院简称（如 示例书院）
  - `rows[].DWDM`: 书院代码（如 150020）
  - `rows[].SJH`: 手机号
  - `rows[].DZXX`: 学校邮箱
  - `rows[].BZ10/BZ11/BZ12`: 扩展字段；实测含班级/辅导员姓名/联系电话等，按业务表实际含义使用
- Notes:
  - 2026-12-21 查询 12210000: 示例书院 / 示例班级 / sid@mail.sustech.edu.cn。

### `ehall.syjyZlList` — 资料列表（zl）

- Endpoint: `POST https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/modules/zl/zl.do`
- Auth: ehall CAS 会话 + syjy 角色
- Purpose: 读取书院教育“资料”模块的公告/附件列表。
- Request: `form: pageSize=100&pageNumber=1&querySetting=[]`
- Response: `{datas:{zl:{totalSize,rows}}, code:'0'}`
- Fields:
  - `datas.zl.rows[].WID`: 资料记录 id
  - `rows[].ZLBT`: 资料标题
  - `rows[].FJ`: 附件 id/URL
- Notes:
  - 2026-12-21 返回 4 条历史资料（2017-2019 年版本）。

### `ehall.syjyZlQuery` — 资料原始表查询

- Endpoint: `POST https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/modules/zl/T_XG_NKD_SYJY_ZL_QUERY.do`
- Auth: ehall CAS 会话 + syjy 角色
- Purpose: 按条件查询资料记录。
- Request: `form: pageSize&pageNumber&querySetting=<JSON数组>`
- Response: `{datas:{T_XG_NKD_SYJY_ZL_QUERY:{totalSize,rows}}, code:'0'}`
- Fields:
  - `rows[]`: 同 zl 列表字段（WID/ZLBT/FJ 等）

### `ehall.syjyZytjList` — 作业提交课程列表（zytj）

- Endpoint: `POST https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/modules/zytj/zytj.do`
- Auth: ehall CAS 会话 + syjy 角色 + 报名已审核通过
- Purpose: 列出当前学生可提交作业的课程（含课程作业 WID、提交期限与当前评分）。
- Request: `form: pageSize=100&pageNumber=1&querySetting=[]`
- Response: `{datas:{zytj:{totalSize,rows}}, code:'0'}`
- Fields:
  - `datas.zytj.rows[].WID`: 课程作业 ID（提交保存时的 WID）
  - `rows[].KCID`: 课程 ID（立项课程 WID）
  - `rows[].KCLXMC`: 立项课程名称
  - `rows[].XSID/XM`: 学号/姓名
  - `rows[].XN/XQ/KCLX`: 学年/学期/课程选择
  - `rows[].ZYFJ`: 已提交作业附件 URL
  - `rows[].TJSJ/GGSJ`: 提交时间/更改时间
  - `rows[].KHKSSJ`: 作业提交截止时间
  - `rows[].ZYTJKSSJ/ZYTJJSSJ`: 作业提交开始/结束时间
  - `rows[].BMSJ`: 报名时间
  - `rows[].ZDBMRS`: 最大报名人数
  - `rows[].PDFS/PDDJ/PDJG/PY/PFR/PFSJ`: 评定分数/等级/结果/评语/评分人/评分时间
- Notes:
  - 报名未审核通过时列表为空（2026-12-21 报名待确认阶段返回 0 行）。

### `ehall.syjyZytjQuery` — 作业提交记录查询

- Endpoint: `POST https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/modules/zytj/T_XG_NKD_SYJY_ZYTJJL_QUERY.do`
- Auth: ehall CAS 会话 + syjy 角色
- Purpose: 查询已提交作业记录（核对 ZYFJ/TJSJ 是否写入）。
- Request: `form: pageSize&pageNumber&querySetting=<JSON数组>（可按 XSID 或 WID 筛选）`
- Response: `{datas:{T_XG_NKD_SYJY_ZYTJJL_QUERY:{totalSize,rows}}, code:'0'}`
- Fields:
  - `rows[].WID`: 课程作业 ID
  - `rows[].KCID`: 课程 ID
  - `rows[].XSID`: 学号
  - `rows[].ZYFJ`: 已提交附件 URL
  - `rows[].TJSJ/GGSJ`: 提交时间/更改时间
  - `rows[].BZ`: 备注
- Notes:
  - 空 querySetting 时 totalSize 可能为 -1（无记录）。

### `ehall.syjyZytjSave` — 保存作业提交

- Endpoint: `POST https://ehall.sustech.edu.cn/xgxsfw/sys/syjy/modules/zytj/T_XG_NKD_SYJY_ZYTJJL_SAVE.do`
- Auth: ehall CAS 会话 + syjy 角色
- Purpose: 把已上传附件 URL 写入课程作业记录（保存提交）。
- Request: `form: ZYFJ=<uploadBigFile 返回的 content.url>&WID=<zytj.WID>&TJSJ=<YYYY-MM-DD HH:mm:ss>（可选 BZ）`
- Response: `{datas:{...:1}, code:'0'}`
- Fields:
  - `ZYFJ`: 附件 URL（uploadBigFile 的 content.url，通常 static.xh.sustech.edu.cn/...）
  - `WID`: 课程作业 ID（zytj 列表行 WID）
  - `TJSJ`: 提交时间
- Notes:
  - 提交后可用 assignmentQuery 查 MY submission 记录核对。

## ehall-xgxsfw

### `ehall.funauthAppConfig` — 应用角色与模块配置

- Endpoint: `GET https://ehall.sustech.edu.cn/xgxsfw/sys/funauthapp/api/getAppConfig/{appShortName}-{appId}.do`
- Auth: ehall CAS 会话 + 对应应用角色
- Purpose: 读取当前账号在该应用里的角色菜单与模块路由（MODULES / HEADER.dropMenu）。
- Request: `path: appShortName、appId；无 query`
- Response: `{MODULES:[...], HEADER:{...}, schoolID, APP_ID}`
- Fields:
  - `MODULES[].title`: 模块标题（课程报名/我的课程/作业提交/资料）
  - `MODULES[].route`: 前端路由/模块名（kcbm/wdkc/zytj/zl）
  - `MODULES[].range`: 模块权限范围编码
  - `HEADER.dropMenu[].id`: 可切换角色 id（本科生组=20150808183545465）
  - `HEADER.dropMenu[].text`: 角色名称
  - `HEADER.dropMenu[].active`: 是否当前角色
  - `schoolID`: 学校代码 14325
  - `APP_ID`: 应用 id
- Notes:
  - syjy 学生角色只有 4 个模块: kcbm/wdkc/zytj/zl。

### `ehall.funauthChangeAppRole` — 切换应用角色

- Endpoint: `GET https://ehall.sustech.edu.cn/xgxsfw/sys/funauthapp/api/changeAppRole/{appShortName}/{roleId}.do`
- Auth: ehall CAS 会话
- Purpose: 为后续模块请求激活角色（如 syjy 本科生组）。
- Request: `path: appShortName、roleId；无 body`
- Response: `{success:true}`
- Fields:
  - `success`: true 表示切换成功
- Notes:
  - 切换错误角色(如 DSW600)后 getAppConfig 不再返回 MODULES、数据请求 403/0；切换后应重新读取配置确认。有效学生角色 syjy=20150808183545465。

## tis-evaluation

### `tis.evaluationAnswerPage` — 评教答卷页（UI 路由）

- Endpoint: `POST https://tis.sustech.edu.cn/evaluationPattern/studentEvaluationAnswerPage`
- Auth: TIS CAS 会话
- Purpose: 渲染单份问卷并加载 getQuestionnaireTopic；完成一步后“下一步”经 stepUpAndDownEvaluationMessage 加载下一份。
- Request: `form: jsonobj=<AES 加密的评价对象 JSON>（由对象列表页 JS 生成）`
- Response: `HTML/SPA（随后 GET getQuestionnaireTopic）`
- Notes:
  - 连续三步: 学生评课程(wjfs=1, 11题) -> 学生评教师(4题) -> 其他信息(助教评价1题+课程投入调查1题+其他意见和建议 textarea)。
  - 提交后 UI 不可修改；historyStudentEvaluationAnswerPage 为只读查看页。

### `tis.evaluationCheckEvaluable` — 任务是否可评

- Endpoint: `POST https://tis.sustech.edu.cn/personnelEvaluation/checkWhetherTheTaskIsEvaluable`
- Auth: TIS CAS 会话
- Purpose: 点击“去评价”时先确认任务仍可评价。
- Request: `JSON body: {rwid}`
- Response: `{code,msg}`
- Fields:
  - `rwid`: 评价任务 id
  - `code`: 200 表示可评价
  - `msg`: 不可评价时的提示
- Notes:
  - 不可评价时前端 $Message.error(res.msg) 并停留在对象列表。

### `tis.evaluationHistoryPage` — 已评问卷查看页（UI 路由）

- Endpoint: `GET https://tis.sustech.edu.cn/evaluationPattern/historyStudentEvaluationAnswerPage`
- Auth: TIS CAS 会话
- Purpose: 只读查看已提交的问卷（含已选分数与第三步评语）；无保存/提交按钮。
- Request: `由对象列表页“查看”生成的页面参数`
- Response: `HTML/SPA（只读）`
- Notes:
  - 2026-12-21 验证历史页能看到已提交的评分与评语文本。

### `tis.evaluationLegacyEvalSite` — 旧教评系统（已失效，勿调用）

- Endpoint: `GET https://eval.sustech.edu.cn/DealSSO.ashx/`
- Auth: CAS 单点（需 isneedcas=true&universitycode=14325）
- Purpose: 历史教评入口；2026-12-21 实测当前用户返回 error.html?msg=当前用户[12210000]不存在教评系统，页面标题“服务已到期”。
- Request: `query: isneedcas=true&universitycode=14325`
- Response: `跳转 error.html`
- Notes:
  - 当前正式入口是 TIS /studentAssess/studentEvaluationTaskPage；不要把 eval.sustech.edu.cn 当现行接口。

### `tis.evaluationQuestionnaireTopic` — 获取评教问卷快照

- Endpoint: `GET https://tis.sustech.edu.cn/personnelEvaluation/getQuestionnaireTopic`
- Auth: TIS CAS 会话
- Purpose: 获取某一问卷/评教对象的题目、题型、选项与分步 id。
- Request: `query: id=&rwid=&wjid=&zdmc=&ypjcs=&xypjcs=&sxz=&pjrdm=&pjrmc=&bpdm=&bpmc=&kcdm=&kcmc=&rwh=&xn=&xq=&xnxq=&pjlxid=&sfksqbpj=&sfscjrwj=&pjfs=&yxsfktjst=&yxdm=&pjzt=&proxyFlag=&proxyTargetCode=`
- Response: `{code:'200', result:[{pjxtWjWjbReturnEntity, pjxtPjjgPjjgckb, onesjmap, pjmap, taskEntity}]}`
- Fields:
  - `result[0].pjxtWjWjbReturnEntity.wjid/wjmc/wjfs/wjzf`: 问卷 id/名称/形式(1打分)/总分
  - `result[0].pjxtWjWjbReturnEntity.nextid/backid`: 分步评价的下一/上一份问卷 id
  - `result[0].pjxtWjWjbReturnEntity.wjzblist[].zmc/tklist[]`: 主题标题 / 题目列表
  - `question.tmid/tgmc/tmlx/tmfz`: 题目 id/题干/题型(1单选,5量表,6简答)/分值
  - `question.tmxxlist`: 选项（xxmc 选项文本；单选提交 xxda）
  - `question.tmxxda/tmxxdaqt`: 作答值（量表在 tmxxda；简答在 tmxxlist[0].xxda）
  - `question.sfbd`: 是否必填（1 必填）
  - `result[0].pjxtPjjgPjjgckb`: 评价对象结果行（pjid/pjzt/pjdf/pjlxmc/sfxxpj）
  - `result[0].onesjmap/pjmap`: 不透明映射，下一步/提交时原样回传
- Notes:
  - 2026-12-21 实测 学生评课程 11题(2×8+9×6=70分)、学生评教师 4题(30分)、其他信息 3题(0分)。

### `tis.evaluationStep` — 分步问卷切换（下一步/上一步）

- Endpoint: `POST https://tis.sustech.edu.cn/personnelEvaluation/stepUpAndDownEvaluationMessage`
- Auth: TIS CAS 会话
- Purpose: 提交当前步骤后加载 nextid 对应的下一份问卷（或上一步）。
- Request: `JSON body: {onesjmap, pjmap, pjrdm, rwid, wjid:<nextid>, xnxq}`
- Response: `{code:'200', result:[同 getQuestionnaireTopic 的问卷结构]}`
- Fields:
  - `onesjmap`: 上一份问卷返回的 onesjmap
  - `pjmap`: 上一份问卷返回的 pjmap
  - `pjrdm`: 学号
  - `rwid`: 任务 id
  - `wjid`: 目标问卷 id（nextid/backid）
  - `xnxq`: 学期 compact（如 2026-20271）
- Notes:
  - 前端“下一步”先 submitformfn('3') 保存当前问卷，再调用本端点。

### `tis.evaluationSubmit` — 保存/提交评教

- Endpoint: `POST https://tis.sustech.edu.cn/personnelEvaluation/submitSaveEvaluation`
- Auth: TIS CAS 会话
- Purpose: 保存当前问卷步骤或最终提交整门课的评价（提交后不可改）。
- Request: `JSON body: {pjidlist, pjjglist, pjzt, proxyFlag, proxyTargetCode}`
- Response: `{code:'200', result:[{pjid,pjbm,sfnm}]}`
- Fields:
  - `pjidlist[]`: {pjid,pjbm,sfnm} 评价结果 id 列表；sfnm=1 匿名
  - `pjjglist[].bprdm/bprmc`: 评价对象代码/名称（课程/教师）
  - `pjjglist[].kcdm/kcmc/rwh`: 课程代码/名称/教学班号
  - `pjjglist[].pjid/pjlx/pjmap`: 评价结果 id/类型(1学生评课程,2学生评教师)/映射
  - `pjjglist[].pjrdm/pjrjsdm/pjrxm`: 学号/软身份/姓名
  - `pjjglist[].pjxxlist[]`: {sjly,sltx,wjid,wjssrwid,wjstctid,wjstid,xxdalist,wtjjy?} 逐题答案
  - `pjjglist[].pjdf/pjfs`: 评价总分/评价方式
  - `pjzt`: 1 保存 / 2 提交（下一步保存也为 2）
  - `proxyFlag/proxyTargetCode`: 代填模式参数，普通学生为空
- Notes:
  - 最终提交后对象列表 lsjgzt=2 -> 已评价；UI 不再提供修改入口。

### `tis.evaluationTaskByRwid` — 任务基本信息

- Endpoint: `GET https://tis.sustech.edu.cn/taskManagement/getTaskByRwid`
- Auth: TIS CAS 会话
- Purpose: 读取任务配置（rwpjxs 评价形式、sfycbc 是否隐藏保存按钮等）。
- Request: `query: rwid=<任务id>`
- Response: `{code:'200', result:{...}}`
- Fields:
  - `result.rwpjxs`: 任务评价形式（5=分步/分布式问卷）
  - `result.sfycbc`: 评价时是否隐藏保存按钮
  - `result.ssyxdm`: 院系管理员可操作范围
- Notes:
  - 页面在 created() 中先读它再加载问卷。

### `tis.studentEvaluationObjectPage` — 学生评价对象列表（UI 路由）

- Endpoint: `GET https://tis.sustech.edu.cn/studentAssess/studentEvaluationObjectPage`
- Auth: TIS CAS 会话
- Purpose: 列出指定类别任务下的待评/已评课程；点击“去评价”进入答卷页。
- Request: `query: yhdm=<学号>&wjid=<firstwjid>&sfyp=0&xnxq=<2026-20271>`
- Response: `HTML 页面（SPA）`
- Fields:
  - `wjid`: 任务 firstwjid（来自 listObtainPersonnelEvaluationTasks）
  - `xnxq`: 学期 compact 值（如 2026-20271）
  - `sfyp`: 0 普通学生评教
- Notes:
  - 页面 JS 先 POST checkWhetherTheTaskIsEvaluable，再用 AES 加密 jsonobj POST 到 /evaluationPattern/studentEvaluationAnswerPage。

### `tis.studentEvaluationTaskPage` — 学生评价任务页面（UI 路由）

- Endpoint: `GET https://tis.sustech.edu.cn/studentAssess/studentEvaluationTaskPage`
- Auth: TIS CAS 会话
- Purpose: 学生评价任务概览页；页面通过 listObtainPersonnelEvaluationTasks 展示类别与“去评价”链接。
- Request: `无 query（登录后访问）`
- Response: `HTML 页面（SPA）`
- Notes:
  - 去评价链接指向 /studentAssess/studentEvaluationObjectPage?yhdm=&wjid=&sfyp=&xnxq=

## tis-navigation

### `tis.userGetMknodeMore` — TIS 二级菜单

- Endpoint: `POST https://tis.sustech.edu.cn/user/getMknodeMore`
- Auth: TIS CAS 会话
- Purpose: 按一级菜单 qxdm 展开二级菜单，找到学生评价任务路由。
- Request: `form: mkdm[]=102（可多个）`
- Response: `数组（含 url/name）`
- Fields:
  - `mkdm[]`: 一级菜单 qxdm
  - `[].url`: 前端路由（如 /studentAssess/studentEvaluationTaskPage）
  - `[].name`: 二级菜单名称（学生评价）
- Notes:
  - 2026-12-21 从 102 业务办理展开得到 /studentAssess/studentEvaluationTaskPage。

### `tis.userMk` — TIS 一级菜单

- Endpoint: `POST https://tis.sustech.edu.cn/user/mk`
- Auth: TIS CAS 会话（cookie）
- Purpose: 列出当前账号的一级菜单（业务查询/业务办理/选课业务等及其 qxdm）。
- Request: `JSON body: {}`
- Response: `[{qxdm,qxmc,...}]`
- Fields:
  - `[].qxdm`: 菜单/权限代码（102=业务办理）
  - `[].qxmc`: 一级菜单名称
  - `[].xtdm`: 系统代码（jwxt）
  - `[].jsmc`: 角色（学生（本））
- Notes:
  - 用于程序化发现 studentAssess 入口；日常可直接用固定路由。

## Existing endpoints — referenced, not re-added

These endpoints were already implemented in the repository before
this session. They are intentionally not duplicated in the catalog.

| id | existing owner | note |
| --- | --- | --- |
| `ehall.cas.login` | `src/leave/auth.ts` | amp-auth-adapter / CAS 登录链已实现，不重复登记 |
| `ehall.leave.identity` | `src/leave/client.ts` | swpubapp getConfigUserInfo.do 已实现，不重复登记 |
| `ehall.leave.studentInfo` | `src/leave/client.ts` | qjgl cxxsbrjbxx.do 已实现，不重复登记 |
| `ehall.serviceBase` | `src/tis/remaining-evaluation.ts / src/leave/auth.ts` | TIS /user/me、/cas 等基础鉴权已在现有代码中 |
| `tis.evaluation.listCourses` | `src/tis/remaining-evaluation.ts` | listEcaluationRalationshipEnriry 已实现（只读状态） |
| `tis.evaluation.listTasks` | `src/tis/remaining-evaluation.ts` | listObtainPersonnelEvaluationTasks 已实现（只读状态） |


## Student club module (xgstgl, 2026-12-23 实测)

| id | endpoint | note |
| --- | --- | --- |
| `ehall.club.appConfig` | `POST /xgxsfw/sys/swpubapp/indexmenu/getAppConfig.do?appId=5952947137384213&appName=xgstgl` | MODULES: dbgl/stxx/sqclst/cjwt；角色 20150808183545465 本科生组 |
| `ehall.club.role` | `POST /xgxsfw/sys/funauthapp/api/changeAppRole/xgstgl/{roleId}.do` + `swpubapp/userinfo/setXgCommonAppRole.do` | 未绑定角色时业务 API 403 |
| `ehall.club.clubs` | `POST /xgxsfw/sys/xgstgl/modules/sqclst/T_XG_NKD_STGL_STXX_QUERY.do` | 217 社团；字段 STMC/STJC/STYWM/STXZ_DISPLAY/STLX_DISPLAY/STJJ/XYCN/JFGL/STQH/STEMAIL/STZC/FJ/STBH/STXJ/STDQZT/FZRXH |
| `ehall.club.members` | `POST /xgxsfw/sys/xgstgl/modules/sqclst/T_XG_NKD_STGL_STCY_QUERY.do` | body `STID=<WID>`；成员含 已入社/待确认/已退社 |
| `ehall.club.advisors` | `POST /xgxsfw/sys/xgstgl/modules/sqclst/T_XG_NKD_STGL_STZDLS_QUERY.do` | body `STID=<WID>`；字段 ZDLSGH/ZDLSDW_DISPLAY/ZDLSYX/ZDLSDH/DQZT_DISPLAY |
| `ehall.club.annualReviews` | `POST /xgxsfw/sys/xgstgl/modules/stns/T_XG_NKD_STGL_STNS_QUERY.do` | 返回全部年审行，本地按 STMC/STBH 过滤 |
| `ehall.club.manage` | `POST /xgxsfw/sys/xgstgl/modules/sqclst/T_XG_NKD_STGL_STMANAGE_QUERY.do` | body `DQZT=0` 是当前账号任社长的社团 |
| `ehall.club.currentApplication` | `POST /xgxsfw/sys/xgstgl/modules/sqclst/sqst_cxdtjstsj.do` | 当前申请成立社团草稿数据 |
| `ehall.club.faq` | `POST /xgxsfw/sys/xgstgl/modules/cjwt/T_XG_NKD_STGL_CJWTGL_QUERY.do` | 常见问题（尚未接入 CLI） |
| `ehall.club.approve` | `POST /xgxsfw/sys/xgstgl/modules/sqclst/T_XG_NKD_STGL_APPRO_RECORD_SAVE.do` | 写接口：邀请/申请记录（`club invite ...` / `club member ...` 流程内自动调用） |
| `ehall.club.write.saveApplyJoin` | `POST /xgxsfw/sys/xgstgl/ClubInfo/saveApplyJoin.do` | 写：加入社团申请（`club join`） |
| `ehall.club.write.saveExitClub` | `POST /xgxsfw/sys/xgstgl/ClubInfo/saveExitClub.do` | 写：退出社团申请（`club exit`） |
| `ehall.club.write.applyJoinSave` | `POST /xgxsfw/sys/xgstgl/modules/sqclst/T_XG_NKD_STGL_APPLY_JOIN_SAVE.do` | 写：邀请记录（SQZT=1, LB=3/8, WID=uuid） |
| `ehall.club.write.inviteMember` | `POST /xgxsfw/sys/xgstgl/modules/sqclst/sqst_yqstcy.do` / `sqst_yqstyjscy.do` | 写：邀请成员（本科生/研究生） |
| `ehall.club.write.inviteAdvisor` | `POST /xgxsfw/sys/xgstgl/modules/sqclst/sq_tjzdls.do` | 写：邀请指导老师（DQZT=4 直接/1 邮件流程） |
| `ehall.club.write.upZw` | `POST /xgxsfw/sys/xgstgl/modules/sqclst/up_zw.do` | 写：成员角色 ZW=2 副社长 / 3 成员 |
| `ehall.club.write.deleteMember` | `POST /xgxsfw/sys/xgstgl/modules/sqclst/T_XG_NKD_STGL_STCY_DELETE.do` | 写：成员记录删除（JSON 数组）+ `scyqjl.do` |
| `ehall.club.write.deleteAdvisor` | `POST /xgxsfw/sys/xgstgl/modules/sqclst/T_XG_NKD_STGL_STZDLS_DELETE.do` | 写：指导老师记录删除 + `scyqjl.do` |
| `ehall.club.write.sendEmail` | `POST /xgxsfw/sys/xgstgl/STSQCL/clubSendEmail.do` | 写（可选）：邀请邮件 `{WID,SID,TYPE:'2'|'3'}` |
| `ehall.club.write.submitFounding` | `POST /xgxsfw/sys/xgstgl/modules/sqclst/T_XG_NKD_STGL_STXX_SAVE.do` + `STSQCL/submit_stxx.do` | 写：保存社团信息并提交成立申请；需 STZC 非空；`STSQCL/getFlowCache.do` 读回 |
| `ehall.club.flowCache` | `POST /xgxsfw/sys/xgstgl/STSQCL/getFlowCache.do` | 成立申请流程步骤（读回） |

备注：ehall 全量服务目录（58 个学生可见应用）无“经费/报销”应用；学生活动平台 (xshdapp) 只有
活动浏览/学生活动管理两个模块且模块 JS 无经费/预算/报销字段。
