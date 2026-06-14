import { SuiClient, getFullnodeUrl } from '@mysten/sui/client';
import type { BalanceChange } from '@mysten/sui/client';
import { readFileSync, writeFileSync, existsSync } from 'fs';

// ===== 配置 =====
const PACKAGE_ID     = '0xTODO';           // 部署后填入
const TARGET_ADDRESS = '0xTODO';           // 要监控的接收地址
const POLL_INTERVAL  = 3_000;              // 轮询间隔（毫秒）
const CURSOR_FILE    = './tx_cursor.json'; // 断点续跑文件

// 要关注的币种类型
// SUI 的 coinType 是标准化的 32 字节地址格式
const SUI_TYPE       = '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI';
const MY_TOKEN_TYPE  = `${PACKAGE_ID}::my_token::MY_TOKEN`;

const WATCHED_TYPES  = new Set([SUI_TYPE, MY_TOKEN_TYPE]);

// ===== 游标持久化 =====

function loadCursor(): string | null {
    if (!existsSync(CURSOR_FILE)) return null;
    try {
        return JSON.parse(readFileSync(CURSOR_FILE, 'utf-8'));
    } catch {
        return null;
    }
}

function saveCursor(cursor: string) {
    writeFileSync(CURSOR_FILE, JSON.stringify(cursor));
}

// ===== 解析余额变动 =====

interface TransferRecord {
    txDigest:    string;
    timestampMs: string;
    coinType:    string;
    amount:      bigint; // 正数 = 收到，负数 = 发出（这里只关注正数）
    sender:      string; // 发送方（amount 最大负变动的地址）
}

function formatCoinType(coinType: string): string {
    if (coinType === SUI_TYPE) return 'SUI';
    if (coinType === MY_TOKEN_TYPE) return 'MY_TOKEN';
    return coinType;
}

// 从 balanceChanges 里找这笔交易的发送方
// 发送方 = 同一个 coinType 下 amount 最小（最负）的地址
function findSender(changes: BalanceChange[], coinType: string, receiver: string): string {
    let minAmount = BigInt(0);
    let sender = 'unknown';

    for (const change of changes) {
        if (change.coinType !== coinType) continue;
        const owner = 'AddressOwner' in change.owner
            ? change.owner.AddressOwner
            : null;
        if (!owner || owner === receiver) continue;

        const amount = BigInt(change.amount);
        if (amount < minAmount) {
            minAmount = amount;
            sender = owner;
        }
    }

    return sender;
}

// ===== 主轮询逻辑 =====

async function poll(client: SuiClient, cursor: string | null): Promise<string | null> {
    const result = await client.queryTransactionBlocks({
        filter: { ToAddress: TARGET_ADDRESS },
        options: {
            showBalanceChanges: true, // 关键：显示每个地址的余额变动
        },
        cursor: cursor ?? undefined,
        limit: 50,
        order: 'ascending',
    });

    for (const tx of result.data) {
        const changes = tx.balanceChanges ?? [];

        // 找出目标地址收到的正向变动
        const received = changes.filter(c => {
            const owner = 'AddressOwner' in c.owner ? c.owner.AddressOwner : null;
            return (
                owner === TARGET_ADDRESS &&
                BigInt(c.amount) > 0n &&
                WATCHED_TYPES.has(c.coinType)
            );
        });

        for (const change of received) {
            const sender = findSender(changes, change.coinType, TARGET_ADDRESS);

            console.log('=== 收到转账 ===');
            console.log('  tx:     ', tx.digest);
            console.log('  时间:   ', tx.timestampMs
                ? new Date(Number(tx.timestampMs)).toISOString()
                : 'unknown');
            console.log('  币种:   ', formatCoinType(change.coinType));
            console.log('  金额:   ', change.amount);
            console.log('  接收方: ', TARGET_ADDRESS);
            console.log('  发送方: ', sender);
            console.log('');
        }
    }

    return result.nextCursor ?? cursor;
}

// ===== 入口 =====

async function main() {
    const client = new SuiClient({ url: getFullnodeUrl('testnet') });
    let cursor   = loadCursor();

    console.log(`监控地址: ${TARGET_ADDRESS}`);
    console.log(`关注币种: SUI, MY_TOKEN`);
    console.log(`轮询间隔: ${POLL_INTERVAL}ms`);
    console.log(`上次游标: ${cursor ?? '从头开始'}`);
    console.log('---');

    while (true) {
        try {
            const newCursor = await poll(client, cursor);
            if (newCursor && newCursor !== cursor) {
                cursor = newCursor;
                saveCursor(cursor);
            }
        } catch (err) {
            console.error('轮询出错:', err);
        }

        await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL));
    }
}

main().catch(console.error);
