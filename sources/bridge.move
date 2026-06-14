module sui_demo::bridge {
    use sui::coin::{Self, Coin};
    use sui::balance::{Self, Balance};
    use sui::transfer;
    use sui::object::{Self, UID};
    use sui::tx_context::{Self, TxContext};
    use sui::event;
    use std::vector;

    // ========== 类型定义 ==========

    // 管理员凭证：持有它 = 拥有 withdraw 权限，不需要 require(msg.sender == owner)
    public struct AdminCap has key, store {
        id: UID,
    }

    // 资金池：泛型支持任意币种
    // Vault<SUI> 存 SUI，Vault<MY_TOKEN> 存 MY_TOKEN，各自独立
    public struct Vault<phantom T> has key {
        id: UID,
        balance: Balance<T>,
    }

    // ========== 事件定义 ==========

    // 充值事件：后台扫链监听这个事件
    public struct DepositEvent has copy, drop {
        sender: address,          // Sui 地址
        evm_address: vector<u8>,  // EVM 地址原始 20 字节
        amount: u64,
    }

    // 提款事件
    public struct WithdrawEvent has copy, drop {
        recipient: address,
        amount: u64,
    }

    // ========== 初始化 ==========

    // 部署时自动调用，AdminCap 转给部署者
    fun init(ctx: &mut TxContext) {
        transfer::transfer(
            AdminCap { id: object::new(ctx) },
            tx_context::sender(ctx)
        );
    }

    // ========== 管理员操作 ==========

    // 创建新的资金池，每种币种需要单独创建一个 Vault
    // 例如：create_vault<SUI>、create_vault<MY_TOKEN>
    public fun create_vault<T>(_cap: &AdminCap, ctx: &mut TxContext) {
        transfer::share_object(Vault<T> {
            id: object::new(ctx),
            balance: balance::zero(),
        });
    }

    // 提款：只有持有 AdminCap 的人才能调用
    public fun withdraw<T>(
        _cap: &AdminCap,
        vault: &mut Vault<T>,
        amount: u64,
        recipient: address,
        ctx: &mut TxContext
    ) {
        let coin = coin::from_balance(
            balance::split(&mut vault.balance, amount),
            ctx
        );
        transfer::public_transfer(coin, recipient);

        event::emit(WithdrawEvent { recipient, amount });
    }

    // ========== 用户操作 ==========

    // 充值：用户调用，传入 Coin 和对应的 EVM 地址
    // evm_address 是 20 字节的原始地址，例如 0x1234...abcd 去掉 0x 后的 bytes
    public fun deposit<T>(
        vault: &mut Vault<T>,
        coin: Coin<T>,
        evm_address: vector<u8>,
        ctx: &TxContext
    ) {
        // EVM 地址必须是 20 字节
        assert!(vector::length(&evm_address) == 20, 1);

        let amount = coin::value(&coin);

        // Coin 转成 Balance 合并进池子，资源被显式消耗
        balance::join(&mut vault.balance, coin::into_balance(coin));

        event::emit(DepositEvent {
            sender: tx_context::sender(ctx),
            evm_address,
            amount,
        });
    }

    // ========== 查询 ==========

    public fun vault_balance<T>(vault: &Vault<T>): u64 {
        balance::value(&vault.balance)
    }
}
