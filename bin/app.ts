#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { SnipStack } from "../lib/snip-stack";

const app = new cdk.App();
new SnipStack(app, "SnipStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? "us-east-1",
  },
  description: "Snip - serverless URL shortener with click analytics",
});
