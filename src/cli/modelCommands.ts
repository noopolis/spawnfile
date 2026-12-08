import type { ModelAuthMethod } from "../shared/index.js";
import { Command } from "commander";

import type { CliHandlers } from "./cliHandlers.js";
import type { CliStreams } from "./cliTypes.js";

export const registerModelCommands = (
  program: Command,
  handlers: CliHandlers,
  streams: CliStreams
): void => {
  const modelCommand = program
    .command("model")
    .description("Edit primary and fallback model declarations");

  modelCommand
    .command("set")
    .description("Set an agent's primary model")
    .argument("<provider>", "Model provider")
    .argument("<name>", "Model name")
    .argument("[path]", "Project directory or Spawnfile path", process.cwd())
    .option("--auth <method>", "Model auth method")
    .option("--key <env>", "Environment variable for api_key auth")
    .option("--compat <compatibility>", "Endpoint compatibility for custom/local models")
    .option("--base-url <url>", "Endpoint base URL for custom/local models")
    .option("--recursive", "Update the target project and its descendants")
    .action(
      async (
        provider: string,
        name: string,
        inputPath: string,
        options: {
          auth?: ModelAuthMethod;
          baseUrl?: string;
          compat?: "anthropic" | "openai";
          key?: string;
          recursive?: boolean;
        }
      ) => {
        const result = await handlers.setProjectPrimaryModel({
          authKey: options.key,
          authMethod: options.auth,
          endpointBaseUrl: options.baseUrl,
          endpointCompatibility: options.compat,
          name,
          path: inputPath,
          provider,
          recursive: options.recursive
        });

        for (const filePath of result.updatedFiles) {
          streams.stdout(`updated ${filePath}`);
        }
      }
    );

  modelCommand
    .command("add-fallback")
    .description("Append a fallback model to an agent")
    .argument("<provider>", "Model provider")
    .argument("<name>", "Model name")
    .argument("[path]", "Project directory or Spawnfile path", process.cwd())
    .option("--auth <method>", "Model auth method")
    .option("--key <env>", "Environment variable for api_key auth")
    .option("--compat <compatibility>", "Endpoint compatibility for custom/local models")
    .option("--base-url <url>", "Endpoint base URL for custom/local models")
    .option("--recursive", "Update the target project and its descendants")
    .action(
      async (
        provider: string,
        name: string,
        inputPath: string,
        options: {
          auth?: ModelAuthMethod;
          baseUrl?: string;
          compat?: "anthropic" | "openai";
          key?: string;
          recursive?: boolean;
        }
      ) => {
        const result = await handlers.addProjectModelFallback({
          authKey: options.key,
          authMethod: options.auth,
          endpointBaseUrl: options.baseUrl,
          endpointCompatibility: options.compat,
          name,
          path: inputPath,
          provider,
          recursive: options.recursive
        });

        for (const filePath of result.updatedFiles) {
          streams.stdout(`updated ${filePath}`);
        }
      }
    );

  modelCommand
    .command("clear-fallbacks")
    .description("Remove all fallback models from an agent")
    .argument("[path]", "Project directory or Spawnfile path", process.cwd())
    .option("--recursive", "Update the target project and its descendants")
    .action(async (inputPath: string, options: { recursive?: boolean }) => {
      const result = await handlers.clearProjectModelFallbacks({
        path: inputPath,
        recursive: options.recursive
      });

      for (const filePath of result.updatedFiles) {
        streams.stdout(`updated ${filePath}`);
      }
    });
};
