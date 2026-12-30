import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { DailyReportsStack } from '../lib/daily-reports-stack';

const synth = () => {
  // Lambda のバンドルは cdk synth で確かめるので、ここでは省く
  const app = new cdk.App({ context: { 'aws:cdk:bundling-stacks': [] } });
  return Template.fromStack(new DailyReportsStack(app, 'TestStack'));
};

describe('DailyReportsStack', () => {
  const template = synth();

  test('日報の Lambda は Node.js 24 で、5分まで動ける', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'index.handler',
      Runtime: 'nodejs24.x',
      Timeout: 300,
    });
  });

  test('平日の日本時間19時に Lambda を起動する', () => {
    template.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'cron(0 10 ? * MON-FRI *)',
      State: 'ENABLED',
      Targets: [Match.objectLike({ Arn: { 'Fn::GetAtt': [Match.stringLikeRegexp('^BacklogDailyReport'), 'Arn'] } })],
    });
  });

  test('SSM の権限は /backlog-api-key の読み取りだけ', () => {
    const statements = Object.values(template.findResources('AWS::IAM::Policy'))
      .flatMap((policy) => policy.Properties.PolicyDocument.Statement);
    // bedrock: 以外の権限をすべて比べる。ssm:* や * を足しても、Deny に変えても失敗する
    const others = statements.filter((statement) =>
      ![statement.Action].flat().every((action: string) => action.startsWith('bedrock:')));

    expect(others).toEqual([{
      Effect: 'Allow',
      Action: 'ssm:GetParameter',
      Resource: {
        'Fn::Join': ['', [
          'arn:aws:ssm:', { Ref: 'AWS::Region' }, ':', { Ref: 'AWS::AccountId' }, ':parameter/backlog-api-key',
        ]],
      },
    }]);
  });
});
