module sui_demo::my_token {
    use sui::coin::{Self, Coin, TreasuryCap};
    use sui::coin_registry;
    use sui::transfer;
    use sui::tx_context::{Self, TxContext};
    use sui::table::{Self, Table};
    use sui::object::{Self, UID};
    use std::option;

    // ========== 类型定义 ==========

    // One Time Witness：模块名大写，只能在 init 中使用一次
    // 用于向框架证明"这是这个 Token 的唯一初始化入口"
    public struct MY_TOKEN has drop {}

    // ERC20 的 approve/transferFrom 等价物
    // 存储所有用户的授权记录
    public struct AllowanceStore has key {
        id: UID,
        // owner -> spender -> amount
        allowances: Table<address, Table<address, u64>>,
    }

    // ========== 初始化 ==========

    // init 只在合约部署时自动调用一次，之后永远无法再调用
    fun init(witness: MY_TOKEN, ctx: &mut TxContext) {
        // 创建币种，返回 TreasuryCap（铸币权）和 CoinMetadata（元信息）
        let (treasury_cap, metadata) = coin::create_currency(
            witness,
            6,                         // decimals（对应 ERC20 的 decimals()）
            b"MYT",                    // symbol（对应 ERC20 的 symbol()）
            b"My Token",               // name（对应 ERC20 的 name()）
            b"A demo ERC20-like token on Sui",
            option::none(),
            ctx
        );

        // TreasuryCap 是资源，转给部署者作为管理员凭证
        // 对应 ERC20 里 owner 地址拥有铸币权
        transfer::public_transfer(treasury_cap, tx_context::sender(ctx));

        // CoinMetadata 共享，任何人可读（只读）
        transfer::public_share_object(metadata);

        // AllowanceStore 共享，所有人都可以调用 approve/transferFrom
        let store = AllowanceStore {
            id: object::new(ctx),
            allowances: table::new(ctx),
        };
        transfer::share_object(store);
    }

    // ========== ERC20 等价接口 ==========

    // totalSupply() — 查询总供应量
    public fun total_supply(cap: &TreasuryCap<MY_TOKEN>): u64 {
        coin::total_supply(cap)
    }

    // balanceOf() — 链上只能查具体某个 Coin 对象的值
    // 某个地址的总余额需要链下聚合所有 Coin<MY_TOKEN> 对象
    public fun balance_of(coin: &Coin<MY_TOKEN>): u64 {
        coin::value(coin)
    }

    // mint() — 铸币，需要持有 TreasuryCap（对应 ERC20 的 _mint）
    // TreasuryCap 是资源，拥有它 = 拥有铸币权，不需要 require(msg.sender == owner)
    public fun mint(
        cap: &mut TreasuryCap<MY_TOKEN>,
        amount: u64,
        recipient: address,
        ctx: &mut TxContext
    ) {
        let coin = coin::mint(cap, amount, ctx);
        transfer::public_transfer(coin, recipient);
    }

    // burn() — 销毁代币，需要持有 TreasuryCap
    public fun burn(
        cap: &mut TreasuryCap<MY_TOKEN>,
        coin: Coin<MY_TOKEN>
    ) {
        coin::burn(cap, coin);
    }

    // transfer() — 转账
    // 注意：Sui 上转账是直接转移 Coin 对象，收款方不会触发任何代码
    // 这也是为什么 Sui 上不存在重入攻击
    public fun transfer(
        coin: Coin<MY_TOKEN>,
        recipient: address
    ) {
        transfer::public_transfer(coin, recipient);
    }

    // transfer() 带分割 — 只转部分余额（对应 ERC20 的 transfer(to, amount)）
    public fun transfer_amount(
        coin: &mut Coin<MY_TOKEN>,
        amount: u64,
        recipient: address,
        ctx: &mut TxContext
    ) {
        // split 从现有 Coin 里分出一部分，创建新的 Coin 对象
        let split_coin = coin::split(coin, amount, ctx);
        transfer::public_transfer(split_coin, recipient);
    }

    // approve() — 授权 spender 可以使用自己的 amount
    public fun approve(
        store: &mut AllowanceStore,
        spender: address,
        amount: u64,
        ctx: &mut TxContext
    ) {
        let owner = tx_context::sender(ctx);

        if (!table::contains(&store.allowances, owner)) {
            table::add(&mut store.allowances, owner, table::new(ctx));
        };

        let owner_table = table::borrow_mut(&mut store.allowances, owner);

        if (table::contains(owner_table, spender)) {
            *table::borrow_mut(owner_table, spender) = amount;
        } else {
            table::add(owner_table, spender, amount);
        };
    }

    // allowance() — 查询授权额度
    public fun allowance(
        store: &AllowanceStore,
        owner: address,
        spender: address
    ): u64 {
        if (!table::contains(&store.allowances, owner)) return 0;
        let owner_table = table::borrow(&store.allowances, owner);
        if (!table::contains(owner_table, spender)) return 0;
        *table::borrow(owner_table, spender)
    }

    // transferFrom() — 使用授权额度转账
    // 注意：这里 coin 必须由调用者提供（Sui 对象模型的特点）
    public fun transfer_from(
        store: &mut AllowanceStore,
        coin: &mut Coin<MY_TOKEN>,
        owner: address,
        recipient: address,
        amount: u64,
        ctx: &mut TxContext
    ) {
        let spender = tx_context::sender(ctx);

        // 检查授权额度
        let current = allowance(store, owner, spender);
        assert!(current >= amount, 0);

        // 扣减授权额度
        let owner_table = table::borrow_mut(&mut store.allowances, owner);
        *table::borrow_mut(owner_table, spender) = current - amount;

        // 转移代币
        let split_coin = coin::split(coin, amount, ctx);
        transfer::public_transfer(split_coin, recipient);
    }
}
