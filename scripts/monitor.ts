import { SuiClient, getFullnodeUrl } from '@mysten/sui/client';
import type { EventId, SuiEvent } from '@mysten/sui/client';
import { readFileSync, writeFileSync, existsSync } from 'fs';

// ===== 配置 =====
const PACKAGE_ID      = '0xTODO'; // 部署后填入
const POLL_INTERVAL   = 3_000;    // 轮询间隔（毫秒）
const CURSOR_FILE     = './cursor.json'; // 记录上次处理位置，重启后可以续跑

const DEPOSIT_EVENT_TYPE  = `${PACKAGE_ID}::bridge::DepositEvent`;
const WITHDRAW_EVENT_TYPE = `${PACKAGE_ID}::bridge::WithdrawEvent`;

// ===== 游标持久化 =====
// 把上次处理到的位置存到文件，避免重启后重复处理历史事件

function loadCursor(): EventId | null {
    if (!existsSync(CURSOR_FILE)) return null;
    try {
        return JSON.parse(readFileSync(CURSOR_FILE, 'utf-8'));
    } catch {
        return null;
    }
}

function saveCursor(cursor: EventId) {
    writeFileSync(CURSOR_FILE, JSON.stringify(cursor));
}

// ===== 事件处理 =====

interface DepositEventFields {
    sender: string;
    evm_address: number[];
    amount: string;
}

interface WithdrawEventFields {
    recipient: string;
    amount: string;
}

function bytesToEvmAddress(bytes: number[]): string {
    return '0x' + bytes.map(b => b.toString(16).padStart(2, '0')).join('');
}

function handleDepositEvent(event: SuiEvent) {
    const fields = event.parsedJson as DepositEventFields;
    console.log('=== Deposit ===');
    console.log('  tx:          ', event.id.txDigest);
    console.log('  时间戳:      ', new Date(Number(event.timestampMs)).toISOString());
    console.log('  Sui 地址:    ', fields.sender);
    console.log('  EVM 地址:    ', bytesToEvmAddress(fields.evm_address));
    console.log('  金额:        ', fields.amount);
    console.log('  币种:        ', event.type.includes('MY_TOKEN') ? 'MY_TOKEN' : 'SUI');
}

function handleWithdrawEvent(event: SuiEvent) {
    const fields = event.parsedJson as WithdrawEventFields;
    console.log('=== Withdraw ===');
    console.log('  tx:          ', event.id.txDigest);
    console.log('  时间戳:      ', new Date(Number(event.timestampMs)).toISOString());
    console.log('  收款地址:    ', fields.recipient);
    console.log('  金额:        ', fields.amount);
}

function handleEvent(event: SuiEvent) {
    if (event.type === DEPOSIT_EVENT_TYPE) {
        handleDepositEvent(event);
    } else if (event.type === WITHDRAW_EVENT_TYPE) {
        handleWithdrawEvent(event);
    }
}

// ===== 轮询单个事件类型 =====

async function pollEvents(
    client: SuiClient,
    eventType: string,
    cursor: EventId | null,
): Promise<EventId | null> {
    const result = await client.queryEvents({
        query: { MoveEventType: eventType },
        cursor: cursor ?? undefined,
        limit: 50,
        order: 'ascending',
    });

    for (const event of result.data) {
        handleEvent(event);
    }

    // 有新事件就返回最新游标，否则保持原游标
    return result.nextCursor ?? cursor;
}

// ===== 主循环 =====

async function main() {
    const client = new SuiClient({ url: getFullnodeUrl('testnet') });

    // 从上次位置续跑，第一次启动从头开始
    let depositCursor  = loadCursor();
    let withdrawCursor: EventId | null = null;

    console.log(`开始监控合约事件: ${PACKAGE_ID}`);
    console.log(`轮询间隔: ${POLL_INTERVAL}ms`);
    console.log(`上次游标: ${depositCursor ? JSON.stringify(depositCursor) : '从头开始'}`);
    console.log('---');

    while (true) {
        try {
            // 分别轮询两种事件
            depositCursor  = await pollEvents(client, DEPOSIT_EVENT_TYPE,  depositCursor);
            withdrawCursor = await pollEvents(client, WITHDRAW_EVENT_TYPE, withdrawCursor);

            // 保存 deposit 游标（withdraw 游标通常跟随 deposit）
            if (depositCursor) saveCursor(depositCursor);

        } catch (err) {
            console.error('轮询出错:', err);
        }

        await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL));
    }
}

main().catch(console.error);
