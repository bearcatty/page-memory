# PB1 本地备份、删除与恢复切片

仅本地合成演练，未安装/定时执行或传到异机。Python标准库加已安装的GnuPG命令行工具；本机演练GnuPG2.5.18。生产GPG工具安装/版本和真实资源须另审。无私钥、真实数据或运营口令进入源码/dist/报告。

## 协作与约束

OP独占store/admin/lifecycle/deletions/backup及相关测试；RD1负责server/proxy/CI/Origin，互不改文件。写入、删除、维护快照共同使用0700数据目录内0600的POSIX advisory lock；支持Linux/macOS服务侧。两个SQLite库分别用在线backup取得同一维护边界的快照，随后放开锁再加密。直接绕过工具写SQLite不受该锁保护。服务与维护工具必须使用同一带维护锁候选；仍运行旧版服务时不能据新CLI声称跨库热备已协调，须在授权维护窗口切同版或停写后再取快照。备份可能短时排队接收服务，客户端仍3秒预算，不等待后端完成才使用本地核心。

归档只收两库、instance.key和删除账本；可明确附加私有operators/progress配置，禁止扫描整个工作区。配置先校验允许结构。生成文件SHA/大小、格式版本、数据集指纹、删除序号清单，GPG公钥加密后独占发布0600文件，输出可信来源应保存的密文SHA。私有暂存目录0700，完成/失败清理；不公开日志中的内容。加密端指定GPG home若含任何私钥即拒绝，只用完整公钥fingerprint，不自动找网络密钥。密码不放CLI参数。公钥加密本身不证明发送方，**恢复必须从独立可信记录提供密文及当前账本的SHA**，不盲信同目录可改的sha文件。

## 运维命令（示例路径，未执行生产）

以下父目录先由授权人员置为0700。公钥ring只放已核指纹的接收公钥，恢复私钥由另一受控位置持有人保管/解锁；不是等待真实公钥才能本地演练。恢复路径必须全新，不覆盖原库、不自动启动或切服务。

```sh
python3 -m beta_service.backup create --data-dir /PRIVATE/live-data \
  --output /PRIVATE/backups/snapshot.gpg --gpg-home /PRIVATE/public-keyring \
  --recipient FULL_TRUSTED_FINGERPRINT --credentials /PRIVATE/operators.json
# 在删除后、备份复制前同步当前账本；独立可信保存输出SHA与序号。
python3 -m beta_service.backup export-ledger --data-dir /PRIVATE/live-data \
  --output /PRIVATE/checkpoints/current-ledger.json
python3 -m beta_service.backup restore --archive /PRIVATE/backups/snapshot.gpg \
  --sha256 TRUSTED_CIPHERTEXT_SHA --gpg-home /PRIVATE/recovery-private-keyring \
  --destination /PRIVATE/new-recovery --ledger /PRIVATE/checkpoints/current-ledger.json \
  --ledger-sha256 TRUSTED_CURRENT_LEDGER_SHA
```

恢复结果为`new-recovery/data/`及可选`private-config/`。管理员会话只在内存，归档不含会话；恢复后重新登录。RD1独立反代token不在本切片归档，恢复时需按其部署契约重新置入并与Caddy同步；不能因两库恢复就自动开放公网。

## 删除留账与拒绝复活

- 反馈库内deletions表仅seq/反馈ID/request_id/删除时刻，无邮箱/说明；同一事务插入留账并删除反馈。提交后才原子发布当前deletion-ledger.json。导出失败不报删除成功；DB删除已提交时，重启或export-ledger从DB重建checkpoint。已删request_id再提交返回410/feedback_deleted，不自动重新建单。
- 恢复旧归档**必须**显式提供来自归档之外的最新可信账本及SHA；校验数据集/HMAC key对应、时间与high-watermark不比归档旧，重放删除，完整性检查并清理90天过期数据，再发布新目录。内置旧账本不能证明备份之后没有删除。
- 拒绝已有目的目录/归档覆盖、错误密钥/密文、hash不符、缺失/错数据集/落后的账本、路径穿越/链接/未知/重复成员、错误SQLite完整性。只接受≤35天归档（未来最多5分钟容差），解密最多300MiB；删除编号保留90天及单调序号，覆盖允许恢复窗口，原内容仍按90天清理。
- **不能靠本地检查证明异机账本确为最新。** 真实自动化必须在删除后可靠同步当前checkpoint到受控恢复方，并记录可信hash/序号，再允许该方恢复；若主机与最新checkpoint一起丢失，不能声称旧归档安全可用。当前未配置外部同步或收据，生产删除与异机灾备门槛仍待验。

## 合成演练与唯一外部缺口

`python3 -m unittest beta_service.tests.test_backup -v`实际生成临时合成GPG密钥，私钥/公钥ring分开；真实HTTP写反馈和事件→CLI加密旧快照→真实授权管理页删除→CLI导出新账本→停原服务→CLI解密恢复至新目录→再启回环服务，核删除重试410、未删反馈同编号200、事件重试不加计数、旧会话401。还验加密篡改/错误密钥、过期清理、跨进程锁及checkpoint导出失败重建；临时密钥与归档清理。未安装GPG时加密用例会明确skip，**不可把skip当加密验收通过**；CI由RD1纳入实际工具可用检查。

真实唯一外部资源交接项：**受控异机恢复保管包**，包含已授权异机目的地、已核完整加密公钥指纹/解密私钥保管人及恢复访问权；需同时接收加密归档与最新删除checkpoint/hash/序号，并验证传输/持久化收据。checkpoint外传前也应使用恢复公钥单独加密，恢复方在私有临时目录解密并核独立可信的明文SHA；本工具导出的JSON仅本地私有，不自动传输或声称外部加密/收据自动化已就绪。用现有已付资源优先，未选定不采购，不阻塞此本地实现；同机两个目录演练不称异机备份完成，不承诺实测RPO/RTO。候选本地能力不等于生产服务已上线。

依据：[SQLite在线backup接口](https://docs.python.org/3/library/sqlite3.html#sqlite3.Connection.backup)、[GnuPG输出/最大解密大小](https://www.gnupg.org/documentation/manuals/gnupg/GPG-Input-and-Output.html)。
