import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import * as backlogjs from 'backlog-js';
import type { Context } from 'aws-lambda';
import { APP_CONFIG } from '../lambda/config';
import { handler } from '../lambda/backlog-daily-report';

const NOW = new Date('2026-01-15T10:00:00Z');
const member = APP_CONFIG.dailyReports.members[0];

const activity = (overrides: { created?: string; projectKey?: string; content?: object } = {}) => ({
  id: 1,
  type: 3,
  created: overrides.created ?? '2026-01-15T03:00:00Z',
  createdUser: { id: member.id, name: member.name },
  project: { id: 1, projectKey: overrides.projectKey ?? 'EST', name: '見積もり' },
  content: {
    id: 1,
    key_id: 42,
    summary: '見積もり画面の修正',
    comment: { id: 1, content: 'レビュー指摘を直した' },
    ...overrides.content,
  },
});

const run = () => handler({}, {} as Context, () => undefined);

describe('handler', () => {
  let ssmSend: jest.SpyInstance;
  let bedrockSend: jest.SpyInstance;
  let getUserActivities: jest.SpyInstance;
  let postIssue: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    ssmSend = jest.spyOn(SSMClient.prototype, 'send').mockImplementation(async () => ({
      Parameter: { Value: JSON.stringify({ API_KEY: 'dummy', HOST: 'example.backlog.com' }) },
    }));
    bedrockSend = jest.spyOn(BedrockRuntimeClient.prototype, 'send').mockImplementation(async () => ({
      output: { message: { role: 'assistant', content: [{ text: '生成した日報' }] } },
    }));
    getUserActivities = jest.spyOn(backlogjs.Backlog.prototype, 'getUserActivities').mockResolvedValue([activity()] as any);
    jest.spyOn(backlogjs.Backlog.prototype, 'getProjectStatuses').mockResolvedValue([] as any);
    postIssue = jest.spyOn(backlogjs.Backlog.prototype, 'postIssue').mockResolvedValue({ id: 100 } as any);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('活動を要約し、Backlog に日報のチケットを作る', async () => {
    await expect(run()).resolves.toMatchObject({ statusCode: 200 });

    const getParameter = ssmSend.mock.calls[0][0] as GetParameterCommand;
    expect(getParameter.input).toEqual({ Name: '/backlog-api-key', WithDecryption: true });

    const converse = bedrockSend.mock.calls[0][0] as ConverseCommand;
    const prompt = converse.input.messages?.[0].content?.[0].text;
    expect(prompt).toContain('コメント: 見積もり画面の修正 (#42)');
    expect(prompt).toContain('レビュー指摘を直した');

    expect(postIssue).toHaveBeenCalledTimes(1);
    expect(postIssue).toHaveBeenCalledWith(expect.objectContaining({
      projectId: APP_CONFIG.dailyReports.projectId,
      summary: `[${member.name}] 日報 [1/15]`,
      description: expect.stringContaining('生成した日報'),
      assigneeId: member.id,
      dueDate: '2026-01-15',
    }));
  });

  test.each([
    ['別の日の活動', activity({ created: '2026-01-14T03:00:00Z' })],
    ['除外プロジェクトの活動', activity({ projectKey: 'DAILY_REPORT' })],
    ['期限日だけの変更', activity({
      content: { comment: undefined, changes: [{ field: 'limitDate', new_value: '2026-01-20', old_value: null, type: 'standard' }] },
    })],
  ])('%sしか無ければ、要約もチケット作成もしない', async (_name, only) => {
    getUserActivities.mockResolvedValue([only]);

    await expect(run()).resolves.toMatchObject({ statusCode: 200 });
    expect(bedrockSend).not.toHaveBeenCalled();
    expect(postIssue).not.toHaveBeenCalled();
  });

  test('モデルの出力が空なら、チケットを作らず 500 を返す', async () => {
    bedrockSend.mockImplementation(async () => ({ output: undefined }));

    await expect(run()).resolves.toMatchObject({ statusCode: 500, error: '出力がありません' });
    expect(postIssue).not.toHaveBeenCalled();
  });
});
