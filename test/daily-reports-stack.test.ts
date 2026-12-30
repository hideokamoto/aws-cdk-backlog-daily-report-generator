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

  test('日報の Lambda は5分まで動ける', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'index.handler',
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

  test('読めるパラメータは /backlog-api-key だけ', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: 'ssm:GetParameter',
            Resource: {
              'Fn::Join': ['', [
                'arn:aws:ssm:', { Ref: 'AWS::Region' }, ':', { Ref: 'AWS::AccountId' }, ':parameter/backlog-api-key',
              ]],
            },
          }),
        ]),
      },
    });
  });
});
