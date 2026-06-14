# SUI 充值提现接入设计方案

## 1. SUI 转账机制与 EVM 的差异

### EVM 的转账模型

在 EVM 上，合约地址就是一个账户，可以直接接收 ETH 和 ERC20 转账。合约可以通过 `receive()` 或 `fallback()` 函数响应转入的资金。因此平台可以把充值合约地址直接作为用户的充值目标地址。

```
用户 → transfer(合约地址, amount) → 合约自动响应，资金进入合约
```

### Sui 的转账模型

Sui 采用对象模型，资金的转移本质上是 **Coin 对象所有权的变更**。

- `transfer::public_transfer(coin, address)` 的接收方必须是**有私钥的普通账户地址**
- 合约（Package）地址只是代码的命名空间，不是账户，**无法接收普通转账**
- 合约中的资金池（Shared Object / Vault）同样无法通过普通转账接收资金，必须调用合约的 `deposit()` 函数

```
❌ 用户 → transfer(合约Vault地址, amount) → 资金锁死，无人能取
✅ 用户 → 调用 deposit(vault, coin) → 资金合法进入 Vault
✅ 用户 → transfer(普通热钱包地址, amount) → 热钱包持有者可以使用
```

### 对接入设计的影响

| 场景 | EVM | Sui |
|--|--|--|
| 直接转账到合约 | 支持 | 不支持 |
| 充值目标地址类型 | 合约地址或普通地址均可 | 只能是有私钥的普通地址 |
| 合约持有资金 | 天然支持 | 需通过函数调用转入 |
| 扫链识别用户 | 合约事件 | 合约事件或 balanceChanges |

---

## 2. 三种可选方案

### 方案一：SUI 地址绑定 + 热钱包归集 + 合约双签提现

#### 完整流程

**充值（首次）：**
```
用户登录平台（EVM/Solana 账户）
→ 点击充值 SUI
→ 前端引导连接 SUI 钱包
→ 用户签名绑定消息（含平台账户 ID）
→ 平台存储绑定：{ sui_address → evm/solana address }
→ 展示平台热钱包地址
→ 用户用原生钱包做普通转账
→ 后台扫链（queryTransactionBlocks by ToAddress）
→ 按 FROM 地址查绑定表 → 上账
```

**充值（已绑定后）：**
```
用户登录 → 点充值 SUI → 展示热钱包地址 → 用户转账 → 后台上账
```

**归集：**
```
后台定时任务：热钱包余额 > 阈值
→ 调用合约 deposit() 函数
→ 资金转入合约 Vault
→ 热钱包保留少量备用金
```

**提现：**
```
用户发起提现（填写 SUI 目标地址 + 数量）
→ 平台生成参数：{ recipient, amount, nonce }
→ 用户用绑定的 SUI 钱包签名
→ 后台业务密钥签名
→ 后台调用合约 withdraw(user_sig, business_sig, params)
→ 合约验证双签 → 从 Vault 转账给目标地址
```

**资金流向：**
```
用户钱包 → 热钱包（普通转账）→ Vault（定期归集）→ 用户提现地址（双签提现）
```

#### 优点
- 充值对用户完全无感，原生钱包直接转账
- 与现有 EVM/Solana 扫链逻辑高度一致（都是 FROM 地址识别）
- Vault 双签保护，热钱包只短暂持有少量资金，安全分层清晰
- 无需对现有登录流程做任何改动
- 扫链逻辑简单，只需要扫描热钱包地址的收款信息，不需要全网扫描

#### 缺点
- 首次充值需要额外连接 SUI 钱包并签名绑定，多一步操作
- 需要维护绑定关系数据库
- 用户只能从绑定的 SUI 地址充值，从其他地址转入无法识别

---

### 方案二：HD/Binance Wallet 钱包派生专属充值地址

#### 完整流程

**充值：**
```
用户登录平台
→ 点击充值 SUI
→ 后台按用户 ID 从 HD 钱包派生专属 SUI 地址
  （派生路径如 m/44'/784'/0'/0/{user_id}
→ 或使用Binance Wallet生成新的地址
→ 展示该专属地址给用户
→ 用户从任意地址做普通转账
→ 后台扫链（监控所有派生地址）
→ 按目标地址反查派生路径 → 得到用户 ID → 上账
```

**归集：**
```
后台定时任务：各派生地址有余额
→ 从各派生地址调用合约 deposit()
→ 资金汇入合约 Vault
```

**提现：**
```
与方案一相同：双签验证 → Vault 转出
```

**资金流向：**
```
用户钱包 → 用户专属派生地址 → Vault（归集）→ 用户提现地址
```

#### 优点
- 用户充值完全无感知，无需绑定，无需连接 SUI 钱包
- 用户可以从任意地址充值（只看目标地址）
- 与交易所标准充值模型一致，体验最佳

#### 缺点
- 平台需要新增 SUI HD 钱包基础设施，管理大量派生地址
- 扫链需要全网扫描，也就是不仅仅是指定地址的转账，而是多个地址
- 归集时需要对每个有余额的派生地址单独发交易，Gas 成本较高
- 派生地址数量随用户增长，扫链压力增加，主要是每次扫描都需要从DB中判断地址是否是需要处理的地址。

---

### 方案三：充值合约 + 传入账户地址

#### 完整流程

**充值：**
```
用户登录平台
→ 点击充值 SUI
→ 前端构造合约调用：deposit(coin, evm_or_solana_address)
→ 用户通过平台 DApp 签名并发送交易
→ 合约触发事件：DepositEvent { sui_sender, account_address, amount }
→ 后台扫合约事件 → 按 account_address 直接上账
```

**归集：**
```
无需归集，资金充值时直接进入合约 Vault
```

**提现：**
```
与方案一相同：双签验证 → Vault 转出
```

**资金流向：**
```
用户钱包 → 合约 Vault（直接，通过 deposit 函数）→ 用户提现地址
```

#### 优点
- 资金直接进 Vault，无需归集流程，架构最简洁
- 无需绑定，账户地址直接通过参数传入
- 扫链逻辑最简单，只需监听合约事件

#### 缺点
- **用户必须调用合约函数而非普通转账**，主流原生钱包（Sui Wallet、Phantom 等）不支持此操作，前端需要支持。
- 需要平台提供专用 DApp 发起合约交易，提高了用户使用门槛
- 不同于用户熟悉的"填地址转账"体验

---

### 三方案对比

| | 方案一（绑定） | 方案二（HD 钱包）| 方案三（合约直充）|
|--|--|--|--|
| 充值用户操作 | 首次绑定，后续普通转账 | 完全无感知，普通转账 | 必须调用合约 |
| 原生钱包支持 | ✅ | ✅ | ❌ |
| 充值识别方式 | FROM 地址查绑定表 | TO 地址查派生路径 | 合约事件中的地址参数 |
| 需要归集流程 | 需要 | 需要 | 不需要 |
| 平台新增基础设施 | 绑定关系数据库 | SUI HD 钱包 | 无 |
| 安全分层 | 热钱包 + Vault 双层 | 派生地址 + Vault 双层 | 直接入 Vault |
| 扫链复杂度 | 中（需查绑定表） | 中（需查派生路径） | 低（直接读事件） |

---

## 3. 现有实现代码参考

### 充值合约（bridge.move）

```move
// 资金池：泛型支持 SUI 和任意 Token
public struct Vault<phantom T> has key {
    id: UID,
    balance: Balance<T>,
}

// 充值事件（方案三使用）
public struct DepositEvent has copy, drop {
    sender: address,
    evm_address: vector<u8>,  // 可扩展为任意链地址
    amount: u64,
}

// 充值函数：用户调用，资金直接进 Vault
public fun deposit<T>(
    vault: &mut Vault<T>,
    coin: Coin<T>,
    evm_address: vector<u8>,
    ctx: &TxContext
) {
    assert!(vector::length(&evm_address) == 20, 1);
    let amount = coin::value(&coin);
    balance::join(&mut vault.balance, coin::into_balance(coin));
    event::emit(DepositEvent { sender: tx_context::sender(ctx), evm_address, amount });
}

// 提现函数：目前由 AdminCap 控制，后续可扩展为双签验证
public fun withdraw<T>(
    _cap: &AdminCap,
    vault: &mut Vault<T>,
    amount: u64,
    recipient: address,
    ctx: &mut TxContext
) {
    let coin = coin::from_balance(balance::split(&mut vault.balance, amount), ctx);
    transfer::public_transfer(coin, recipient);
    event::emit(WithdrawEvent { recipient, amount });
}
```

### 扫链：监听合约事件（方案三适用）

```typescript
// 轮询合约 DepositEvent
const result = await client.queryEvents({
    query: { MoveEventType: `${PACKAGE_ID}::bridge::DepositEvent` },
    cursor: cursor ?? undefined,
    limit: 50,
    order: 'ascending',
});
// 游标持久化，支持断点续跑
```

### 扫链：监听普通转账（方案一、二适用）

```typescript
// 监控热钱包/派生地址的收款记录
const result = await client.queryTransactionBlocks({
    filter: { ToAddress: HOT_WALLET_ADDRESS },
    options: { showBalanceChanges: true },
    cursor: cursor ?? undefined,
    order: 'ascending',
});
// 从 balanceChanges 提取 FROM 地址和金额
```

---

## 4. 遗留问题

### 问题一：提现是否需要用户签名

**背景**：目前合约提现由 `AdminCap` 控制，只需后台持有 AdminCap 即可发起提现，无需用户参与。

SUI链本身支持EVM和Solana上的签名验证。

**待决策**：
- 方案 A（仅业务签名）：后台审核通过后直接发起提现，用户只需在平台填写提现申请。实现简单，但链上无用户授权记录。
- 方案 B（用户 + 业务双签）：合约要求同时验证用户的 SUI 钱包签名和业务方签名，安全性更高，有链上不可抵赖的授权记录，但要求用户必须有 SUI 钱包且需要在提现时签名。

---

### 问题二：是否需要合约，用户资金归集到热钱包是否可行

**背景**：合约的核心价值是托管资金并用链上逻辑保证资金安全。如果只用热钱包，资金安全完全依赖私钥保管。

**待决策**：
- 仅热钱包：架构最简单，无合约部署和维护成本，但资金安全依赖私钥，风险集中。
- 热钱包 + 合约 Vault：分层安全，热钱包只短暂持有少量资金，大部分资金在合约保护下，即使热钱包私钥泄漏损失也有限。

---

### 问题三：是否无论用户登录哪条链都显示 SUI 的充值和提现

**背景**：平台支持 EVM、Solana、SUI 多链用户，但账户是按链隔离还是统一视图尚未确定。

**待决策**：
- 统一账户视图：无论用哪条链登录，都能看到并操作所有链的资产（包括 SUI）。需要跨链账户关联机制（如方案一的绑定）。

---

### 问题四：是否支持 SUI 上的其他 Token

**背景**：除 SUI 原生代币外，SUI 上还有 USDC、USDT 等其他 Token，均以 `Coin<T>` 形式存在。

**待决策**：
- 仅支持原生 SUI：范围小，实现简单，先跑通主流程。
- 支持 SUI + 主流稳定币（USDC/USDT）：现有合约已通过泛型 `Vault<T>` 支持任意 Token，技术上无需改动合约，主要增加后台扫链配置和前端展示。
- 支持任意 Token：完全开放，需要 Token 白名单管理机制防止垃圾代币。

---

*文档创建时间：2026-06-15*
*项目路径：sui-demo/*
