import { SuiClient, getFullnodeUrl } from '@mysten/sui/client';
import { Transaction } from '@mysten/sui/transactions';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { decodeSuiPrivateKey } from '@mysten/sui/cryptography';

// ===== 部署后填入这里 =====
const CONFIG = {
    PACKAGE_ID:      '0xTODO', // sui client publish 后的 packageId
    SUI_VAULT_ID:    '0xTODO', // create_vault<SUI> 后的对象 ID
    TOKEN_VAULT_ID:  '0xTODO', // create_vault<MY_TOKEN> 后的对象 ID
    ADMIN_CAP_ID:    '0xTODO', // AdminCap 对象 ID（部署者钱包里）
    TREASURY_CAP_ID: '0xTODO', // TreasuryCap<MY_TOKEN> 对象 ID（部署者钱包里）
};

const SUI_TYPE       = '0x2::sui::SUI';
const MY_TOKEN_TYPE  = `${CONFIG.PACKAGE_ID}::my_token::MY_TOKEN`;

// ===== 工具函数 =====

// EVM 地址（带或不带 0x 前缀）→ 20 字节数组
function evmAddressToBytes(address: string): number[] {
    const hex = address.startsWith('0x') ? address.slice(2) : address;
    if (hex.length !== 40) throw new Error(`EVM 地址格式错误: ${address}`);
    const bytes: number[] = [];
    for (let i = 0; i < 40; i += 2) {
        bytes.push(parseInt(hex.slice(i, i + 2), 16));
    }
    return bytes;
}

function getKeypair(): Ed25519Keypair {
    const key = process.env.SUI_PRIVATE_KEY;
    if (!key) throw new Error('请设置环境变量 SUI_PRIVATE_KEY（格式：suiprivkey1...）');
    const { secretKey } = decodeSuiPrivateKey(key);
    return Ed25519Keypair.fromSecretKey(secretKey);
}

// ===== 充值 SUI =====
async function depositSUI(
    client: SuiClient,
    keypair: Ed25519Keypair,
    amount: bigint,         // 单位：MIST（1 SUI = 1_000_000_000 MIST）
    evmAddress: string,
) {
    console.log(`\n[depositSUI] amount=${amount} MIST, evm=${evmAddress}`);

    const tx = new Transaction();

    // 从 gas coin 里分出指定数量，作为存入的 Coin<SUI>
    const [coin] = tx.splitCoins(tx.gas, [tx.pure.u64(amount)]);

    tx.moveCall({
        target: `${CONFIG.PACKAGE_ID}::bridge::deposit`,
        typeArguments: [SUI_TYPE],
        arguments: [
            tx.object(CONFIG.SUI_VAULT_ID),
            coin,
            tx.pure.vector('u8', evmAddressToBytes(evmAddress)),
        ],
    });

    const result = await client.signAndExecuteTransaction({
        signer: keypair,
        transaction: tx,
        options: { showEvents: true, showEffects: true },
    });

    console.log('交易 digest:', result.digest);
    console.log('事件:', JSON.stringify(result.events, null, 2));
}

// ===== 充值 MY_TOKEN =====
async function depositMyToken(
    client: SuiClient,
    keypair: Ed25519Keypair,
    amount: bigint,
    evmAddress: string,
) {
    console.log(`\n[depositMyToken] amount=${amount}, evm=${evmAddress}`);

    const address = keypair.getPublicKey().toSuiAddress();

    // 查询钱包里的 MY_TOKEN coin 对象
    const { data: coins } = await client.getCoins({
        owner: address,
        coinType: MY_TOKEN_TYPE,
    });

    if (coins.length === 0) throw new Error('钱包里没有 MY_TOKEN，请先 mint');

    const tx = new Transaction();

    // 用第一个 coin 对象，从中分出指定数量
    const primaryCoin = tx.object(coins[0].coinObjectId);
    const [splitCoin] = tx.splitCoins(primaryCoin, [tx.pure.u64(amount)]);

    tx.moveCall({
        target: `${CONFIG.PACKAGE_ID}::bridge::deposit`,
        typeArguments: [MY_TOKEN_TYPE],
        arguments: [
            tx.object(CONFIG.TOKEN_VAULT_ID),
            splitCoin,
            tx.pure.vector('u8', evmAddressToBytes(evmAddress)),
        ],
    });

    const result = await client.signAndExecuteTransaction({
        signer: keypair,
        transaction: tx,
        options: { showEvents: true, showEffects: true },
    });

    console.log('交易 digest:', result.digest);
    console.log('事件:', JSON.stringify(result.events, null, 2));
}

// ===== 管理员提款 SUI =====
async function withdrawSUI(
    client: SuiClient,
    keypair: Ed25519Keypair,
    amount: bigint,
    recipient: string,
) {
    console.log(`\n[withdrawSUI] amount=${amount} MIST, recipient=${recipient}`);

    const tx = new Transaction();

    tx.moveCall({
        target: `${CONFIG.PACKAGE_ID}::bridge::withdraw`,
        typeArguments: [SUI_TYPE],
        arguments: [
            tx.object(CONFIG.ADMIN_CAP_ID),
            tx.object(CONFIG.SUI_VAULT_ID),
            tx.pure.u64(amount),
            tx.pure.address(recipient),
        ],
    });

    const result = await client.signAndExecuteTransaction({
        signer: keypair,
        transaction: tx,
        options: { showEvents: true, showEffects: true },
    });

    console.log('交易 digest:', result.digest);
    console.log('事件:', JSON.stringify(result.events, null, 2));
}

// ===== 管理员提款 MY_TOKEN =====
async function withdrawMyToken(
    client: SuiClient,
    keypair: Ed25519Keypair,
    amount: bigint,
    recipient: string,
) {
    console.log(`\n[withdrawMyToken] amount=${amount}, recipient=${recipient}`);

    const tx = new Transaction();

    tx.moveCall({
        target: `${CONFIG.PACKAGE_ID}::bridge::withdraw`,
        typeArguments: [MY_TOKEN_TYPE],
        arguments: [
            tx.object(CONFIG.ADMIN_CAP_ID),
            tx.object(CONFIG.TOKEN_VAULT_ID),
            tx.pure.u64(amount),
            tx.pure.address(recipient),
        ],
    });

    const result = await client.signAndExecuteTransaction({
        signer: keypair,
        transaction: tx,
        options: { showEvents: true, showEffects: true },
    });

    console.log('交易 digest:', result.digest);
    console.log('事件:', JSON.stringify(result.events, null, 2));
}

// ===== mint MY_TOKEN（用于测试）=====
async function mintMyToken(
    client: SuiClient,
    keypair: Ed25519Keypair,
    amount: bigint,
    recipient: string,
) {
    console.log(`\n[mintMyToken] amount=${amount}, recipient=${recipient}`);

    const tx = new Transaction();

    tx.moveCall({
        target: `${CONFIG.PACKAGE_ID}::my_token::mint`,
        typeArguments: [],
        arguments: [
            tx.object(CONFIG.TREASURY_CAP_ID),
            tx.pure.u64(amount),
            tx.pure.address(recipient),
        ],
    });

    const result = await client.signAndExecuteTransaction({
        signer: keypair,
        transaction: tx,
        options: { showEffects: true },
    });

    console.log('交易 digest:', result.digest);
}

// ===== 主流程 =====
async function main() {
    const keypair = getKeypair();
    const address = keypair.getPublicKey().toSuiAddress();
    const client  = new SuiClient({ url: getFullnodeUrl('testnet') });

    console.log('当前地址:', address);

    const EVM_ADDRESS = '0x1234567890123456789012345678901234567890'; // 替换为真实 EVM 地址

    // 1. 先 mint 一些 MY_TOKEN 到自己钱包（管理员操作）
    await mintMyToken(client, keypair, 1_000_000n, address);

    // 2. 充值 SUI（0.1 SUI = 100_000_000 MIST）
    await depositSUI(client, keypair, 100_000_000n, EVM_ADDRESS);

    // 3. 充值 MY_TOKEN
    await depositMyToken(client, keypair, 500_000n, EVM_ADDRESS);

    // 4. 管理员提款 SUI 给自己
    await withdrawSUI(client, keypair, 50_000_000n, address);

    // 5. 管理员提款 MY_TOKEN 给自己
    await withdrawMyToken(client, keypair, 100_000n, address);
}

main().catch(console.error);
