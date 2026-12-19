import { Client, Transport, createClient } from '@connectrpc/connect'

import { compareVersions } from '../../version'
import {
  ConnectionConfig,
  ConnectionOpts,
  KEEPALIVE_PING_HEADER,
  KEEPALIVE_PING_INTERVAL_SEC,
  setupRequestController,
  Username,
} from '../../connectionConfig'
import {
  checkSandboxHealth,
  EnvdApiClient,
  handleProcessStartEvent,
} from '../../envd/api'
import {
  ConnectResponse,
  Process as ProcessService,
  StartResponse,
} from '../../envd/process/process_pb'
import {
  authenticationHeader,
  handleRpcErrorWithHealthCheck,
  killProcess,
  SandboxHealthCheck,
} from '../../envd/rpc'
import { ENVD_COMMANDS_STDIN, ENVD_ENVD_CLOSE } from '../../envd/versions'
import { InvalidArgumentError, SandboxError, NotFoundError } from '../../errors'
import {
  CommandExitError,
  CommandHandle,
  CommandOutput,
  CommandResult,
} from './commandHandle'
import { CommandInputHandle, CommandStreamInputOpts } from './inputHandle'
export { Pty } from './pty'

const DEFAULT_THRONG_TIMEOUT_MS = 180_000

export interface ThrongPlanOpts extends CommandRequestOpts {
  /**
   * Install Throng 0.5.20 via mise on first use instead of relying on PATH.
   * @default false
   */
  install?: boolean
  /**
   * Command timeout in milliseconds.
   * @default 180_000
   */
  timeoutMs?: number
}

const DEFAULT_SHELL = ['/bin/bash', '-l', '-c']

/**
 * Options for sending a command request.
 */
export interface CommandRequestOpts extends Partial<
  Pick<ConnectionOpts, 'requestTimeoutMs' | 'signal'>
> {}

/**
 * Options for starting a new command.
 */
export interface CommandStartOpts extends CommandRequestOpts {
  /**
   * If true, starts command in the background and the method returns immediately.
   * You can use {@link CommandHandle.wait} to wait for the command to finish.
   */
  background?: boolean
  /**
   * Working directory for the command.
   *
   * @default // home directory of the user used to start the command
   */
  cwd?: string
  /**
   * User to run the command as.
   *
   * @default `default Sandbox user (as specified in the template)`
   */
  user?: Username
  /**
   * Environment variables used for the command.
   *
   * This overrides the default environment variables from `Sandbox` constructor.
   *
   * @default `{}`
   */
  envs?: Record<string, string>
  /**
   * Shell used to run the command, as the executable followed by its arguments.
   * The command is passed as the last argument, e.g. `['/bin/sh', '-c']` runs `/bin/sh -c <cmd>`.
   * Throws {@link InvalidArgumentError} if `shell` is not an array, is empty, or its first element (the executable) is empty.
   *
   * @default `['/bin/bash', '-l', '-c']`
   */
  shell?: readonly string[]
  /**
   * Callback for command stdout output.
   */
  onStdout?: (data: string) => void | Promise<void>
  /**
   * Callback for command stderr output.
   */
  onStderr?: (data: string) => void | Promise<void>
  /**
   * If false, stdout and stderr are not accumulated in memory and are
   * `undefined` on the {@link CommandHandle} and {@link CommandResult}.
   * Use `onStdout`/`onStderr` to consume the output instead.
   *
   * @default true
   */
  retainOutput?: boolean
  /**
   * If true, command stdin is kept open and you can send data to it using {@link Commands.sendStdin} or {@link CommandHandle.sendStdin}.
   * @default false
   */
  stdin?: boolean
  /**
   * Timeout for the command in **milliseconds**.
   *
   * @default 60_000 // 60 seconds
   */
  timeoutMs?: number
}

/**
 * Options for connecting to a command.
 */
export type CommandConnectOpts = Pick<
  CommandStartOpts,
  'onStderr' | 'onStdout' | 'retainOutput' | 'timeoutMs'
> &
  CommandRequestOpts

/**
 * Information about a command, PTY session or start command running in the sandbox as process.
 */
export interface ProcessInfo {
  /**
   * Process ID.
   */
  pid: number
  /**
   * Custom tag used for identifying special commands like start command in the custom template.
   */
  tag?: string
  /**
   * Command that was executed.
   */
  cmd: string
  /**
   * Command arguments.
   */
  args: string[]
  /**
   * Environment variables used for the command.
   */
  envs: Record<string, string>
  /**
   * Executed command working directory.
   */
  cwd?: string
}

/**
 * Module for starting and interacting with commands in the sandbox.
 */
export class Commands {
  protected readonly rpc: Client<typeof ProcessService>
  private readonly streamingRpc: Client<typeof ProcessService>

  private readonly defaultProcessConnectionTimeout = 60_000 // 60 seconds
  private readonly envdVersion: string
  private readonly checkHealth: SandboxHealthCheck

  constructor(
    transport: Transport,
    private readonly envdApi: EnvdApiClient,
    private readonly connectionConfig: ConnectionConfig,
    streamingTransport: Transport
  ) {
    this.rpc = createClient(ProcessService, transport)
    this.streamingRpc = createClient(ProcessService, streamingTransport)
    this.envdVersion = envdApi.version
    this.checkHealth = () => checkSandboxHealth(this.envdApi)
  }

  /**
   * @hidden
   * @internal
   */
  get supportsStdinClose(): boolean {
    return compareVersions(this.envdVersion, ENVD_ENVD_CLOSE) >= 0
  }

  /**
   * Ask Throng for a plan in a trusted checkout. The configured model may
   * receive source and incur charges. Repository settings can change providers
   * and load MCP servers. Plan mode is not a security boundary.
   *
   * @param task Planning instructions, passed over stdin.
   * @param cwd Path to a trusted checkout in the sandbox.
   * @param opts Optional installation, timeout and request options.
   * @returns The final plan without progress events.
   * @throws {SandboxError} If command execution, transport or planning fails.
   * @example
   * ```typescript
   * const plan = await sandbox.commands.runThrongPlan('Review the migration', '/repo')
   * ```
   */
  async runThrongPlan(
    task: string,
    cwd: string,
    opts?: ThrongPlanOpts
  ): Promise<string> {
    const prefix = opts?.install
      ? 'mise --no-config x aqua:Mattbusel/throng@0.5.20 -- '
      : ''
    const request = {
      requestTimeoutMs: opts?.requestTimeoutMs,
      signal: opts?.signal,
    }
    const handle = await this.run(
      prefix + 'throng --mode plan --repo . --json -p -',
      {
        ...request,
        cwd,
        background: true,
        stdin: true,
        timeoutMs: opts?.timeoutMs ?? DEFAULT_THRONG_TIMEOUT_MS,
      }
    )
    let stdout: string
    let missing: NotFoundError | undefined
    try {
      try {
        await handle.sendStdin(task, request)
        await handle.closeStdin(request)
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error
        // A startup error can race the first stdin request.
        missing = error
      }
      stdout = (await handle.wait()).stdout.trimEnd()
    } catch (error) {
      if (error instanceof CommandExitError) {
        throw new SandboxError('Throng exited with code ' + error.exitCode)
      }
      await handle.kill().catch(() => false)
      throw missing ?? error
    }
    if (missing) throw missing
    let result
    try {
      result = JSON.parse(stdout.slice(stdout.lastIndexOf('\n') + 1))
    } catch {
      throw new SandboxError('Throng did not return a complete plan')
    }
    if (
      result?.type !== 'result' ||
      result.exit_code !== 0 ||
      result.outcome?.stopped ||
      typeof result.outcome?.text !== 'string' ||
      !result.outcome.text.trim()
    ) {
      throw new SandboxError('Throng did not return a complete plan')
    }
    return result.outcome.text
  }

  /**
   * List all running commands and PTY sessions.
   *
   * @param opts connection options.
   *
   * @returns list of running commands and PTY sessions.
   */
  async list(opts?: CommandRequestOpts): Promise<ProcessInfo[]> {
    try {
      const res = await this.rpc.list(
        {},
        {
          signal: this.connectionConfig.getSignal(
            opts?.requestTimeoutMs,
            opts?.signal
          ),
        }
      )

      return res.processes.map((p) => ({
        pid: p.pid,
        ...(p.tag && { tag: p.tag }),
        args: p.config!.args,
        envs: p.config!.envs,
        cmd: p.config!.cmd,
        ...(p.config!.cwd && { cwd: p.config!.cwd }),
      }))
    } catch (err) {
      throw await handleRpcErrorWithHealthCheck(err, this.checkHealth)
    }
  }

  /**
   * Send data to command stdin.
   *
   * @param pid process ID of the command. You can get the list of running commands using {@link Commands.list}.
   * @param data data to send to the command.
   * @param opts connection options.
   */
  async sendStdin(
    pid: number,
    data: string | Uint8Array,
    opts?: CommandRequestOpts
  ): Promise<void> {
    try {
      const payload =
        typeof data === 'string' ? new TextEncoder().encode(data) : data

      await this.rpc.sendInput(
        {
          process: {
            selector: {
              case: 'pid',
              value: pid,
            },
          },
          input: {
            input: {
              case: 'stdin',
              value: payload,
            },
          },
        },
        {
          signal: this.connectionConfig.getSignal(
            opts?.requestTimeoutMs,
            opts?.signal
          ),
        }
      )
    } catch (err) {
      throw await handleRpcErrorWithHealthCheck(err, this.checkHealth)
    }
  }

  /**
   * Open a persistent input stream to a command.
   *
   * Input sent through this stream is ordered relative to other `send` calls.
   * Use this instead of {@link Commands.sendStdin} when ordering matters; each
   * `sendStdin` call is a separate request. The stream sends keepalive messages
   * while idle.
   *
   * In browsers, this requires fetch request-body streaming support (Chromium
   * over HTTP/2).
   *
   * @param pid Process ID of the command.
   * @param opts Optional stream timeout and abort signal. `timeoutMs` defaults to `STREAM_INPUT_TIMEOUT_MS` (60_000 milliseconds).
   * @returns A handle whose `send()` method queues input in order and whose `close()` method ends the stream and waits for envd.
   * @throws {NotFoundError} If the command does not exist, surfaced from `send()` or `close()`.
   * @throws {TimeoutError} If the stream timeout expires, surfaced from `send()` or `close()`.
   * @example
   * ```ts
   * const input = sandbox.commands.streamInput(pid)
   * await input.send('hello\n')
   * await input.close()
   * ```
   */
  streamInput(
    pid: number,
    opts: CommandStreamInputOpts = {}
  ): CommandInputHandle {
    return new CommandInputHandle(
      this.streamingRpc,
      pid,
      'stdin',
      opts,
      this.checkHealth
    )
  }

  /**
   * Close command stdin.
   *
   * This signals EOF to the command. The command must have been started with `stdin: true`.
   *
   * @param pid process ID of the command. You can get the list of running commands using {@link Commands.list}.
   * @param opts connection options.
   */
  async closeStdin(pid: number, opts?: CommandRequestOpts): Promise<void> {
    if (!this.supportsStdinClose) {
      throw new SandboxError(
        `Sandbox envd version ${this.envdVersion} doesn't support closeStdin. Please rebuild your template to pick up the latest sandbox version.`
      )
    }

    try {
      await this.rpc.closeStdin(
        {
          process: {
            selector: {
              case: 'pid',
              value: pid,
            },
          },
        },
        {
          signal: this.connectionConfig.getSignal(
            opts?.requestTimeoutMs,
            opts?.signal
          ),
        }
      )
    } catch (err) {
      throw await handleRpcErrorWithHealthCheck(err, this.checkHealth)
    }
  }

  /**
   * Kill a running command specified by its process ID.
   * It uses `SIGKILL` signal to kill the command.
   *
   * @param pid process ID of the command. You can get the list of running commands using {@link Commands.list}.
   * @param opts connection options.
   *
   * @returns `true` if the command was killed, `false` if the command was not found.
   */
  async kill(pid: number, opts?: CommandRequestOpts): Promise<boolean> {
    return killProcess(
      this.rpc,
      pid,
      this.connectionConfig.getSignal(opts?.requestTimeoutMs, opts?.signal),
      this.checkHealth
    )
  }

  /**
   * Connect to a running command.
   * You can use {@link CommandHandle.wait} to wait for the command to finish and get execution results.
   *
   * @param pid process ID of the command to connect to. You can get the list of running commands using {@link Commands.list}.
   * @param opts connection options.
   *
   * @returns `CommandHandle` handle to interact with the running command.
   */
  async connect<RetainOutput extends boolean | undefined = undefined>(
    pid: number,
    opts?: CommandConnectOpts & { retainOutput?: RetainOutput }
  ): Promise<CommandHandle<CommandOutput<RetainOutput>>> {
    const requestTimeoutMs =
      opts?.requestTimeoutMs ?? this.connectionConfig.requestTimeoutMs

    const { controller, clearStartTimeout, cleanup } = setupRequestController(
      requestTimeoutMs,
      opts?.signal
    )

    const events = this.rpc.connect(
      {
        process: {
          selector: {
            case: 'pid',
            value: pid,
          },
        },
      },
      {
        signal: controller.signal,
        headers: {
          [KEEPALIVE_PING_HEADER]: KEEPALIVE_PING_INTERVAL_SEC.toString(),
        },
        timeoutMs: opts?.timeoutMs ?? this.defaultProcessConnectionTimeout,
      }
    )

    return this.createHandle<CommandOutput<RetainOutput>>(
      events,
      clearStartTimeout,
      cleanup,
      opts
    )
  }

  /**
   * Start a new command and wait until it finishes executing.
   *
   * @param cmd command to execute.
   * @param opts options for starting the command.
   *
   * @returns `CommandResult` result of the command execution.
   */
  async run<RetainOutput extends boolean | undefined = undefined>(
    cmd: string,
    opts?: CommandStartOpts & {
      background?: false
      retainOutput?: RetainOutput
    }
  ): Promise<CommandResult<CommandOutput<RetainOutput>>>

  /**
   * Start a new command in the background.
   * You can use {@link CommandHandle.wait} to wait for the command to finish and get its result.
   *
   * @param cmd command to execute.
   * @param opts options for starting the command
   *
   * @returns `CommandHandle` handle to interact with the running command.
   */
  async run<RetainOutput extends boolean | undefined = undefined>(
    cmd: string,
    opts: CommandStartOpts & { background: true; retainOutput?: RetainOutput }
  ): Promise<CommandHandle<CommandOutput<RetainOutput>>>

  // NOTE - The following overload seems redundant, but it's required to make the type inference work correctly.

  /**
   * Start a new command.
   *
   * @param cmd command to execute.
   * @param opts options for starting the command.
   *   - `opts.background: true` - runs in background, returns `CommandHandle`
   *   - `opts.background: false | undefined` - waits for completion, returns `CommandResult`
   *
   * @returns Either a `CommandHandle` or a `CommandResult` (depending on `opts.background`).
   */
  async run<RetainOutput extends boolean | undefined = undefined>(
    cmd: string,
    opts?: CommandStartOpts & {
      background?: boolean
      retainOutput?: RetainOutput
    }
  ): Promise<
    | CommandHandle<CommandOutput<RetainOutput>>
    | CommandResult<CommandOutput<RetainOutput>>
  >
  async run(
    cmd: string,
    opts?: CommandStartOpts & { background?: boolean }
  ): Promise<
    CommandHandle<string | undefined> | CommandResult<string | undefined>
  > {
    const proc = await this.start(cmd, opts)

    return opts?.background ? proc : proc.wait()
  }

  private async start(
    cmd: string,
    opts?: CommandStartOpts
  ): Promise<CommandHandle<string | undefined>> {
    if (
      opts?.stdin === false &&
      compareVersions(this.envdVersion, ENVD_COMMANDS_STDIN) < 0
    ) {
      throw new SandboxError(
        `Sandbox envd version ${this.envdVersion} can't specify stdin, it's always turned on. Please rebuild your template if you need this feature.`
      )
    }

    const shellOpt = opts?.shell ?? DEFAULT_SHELL
    if (!Array.isArray(shellOpt) || !shellOpt[0]) {
      throw new InvalidArgumentError(
        "`shell` must start with the executable, e.g. `['/bin/sh', '-c']`. Omit `shell` to use the default `['/bin/bash', '-l', '-c']`."
      )
    }
    const [shell, ...shellArgs] = shellOpt

    const requestTimeoutMs =
      opts?.requestTimeoutMs ?? this.connectionConfig.requestTimeoutMs

    const { controller, clearStartTimeout, cleanup } = setupRequestController(
      requestTimeoutMs,
      opts?.signal
    )

    const events = this.rpc.start(
      {
        process: {
          cmd: shell,
          cwd: opts?.cwd,
          envs: opts?.envs,
          args: [...shellArgs, cmd],
        },
        stdin: opts?.stdin || false,
      },
      {
        headers: {
          ...authenticationHeader(this.envdVersion, opts?.user),
          [KEEPALIVE_PING_HEADER]: KEEPALIVE_PING_INTERVAL_SEC.toString(),
        },
        signal: controller.signal,
        timeoutMs: opts?.timeoutMs ?? this.defaultProcessConnectionTimeout,
      }
    )

    return this.createHandle<string | undefined>(
      events,
      clearStartTimeout,
      cleanup,
      opts
    )
  }

  private async createHandle<Output extends string | undefined>(
    events: AsyncIterable<StartResponse | ConnectResponse>,
    clearStartTimeout: () => void,
    cleanup: () => void,
    opts?: Pick<CommandStartOpts, 'onStdout' | 'onStderr' | 'retainOutput'>
  ): Promise<CommandHandle<Output>> {
    try {
      const pid = await handleProcessStartEvent(events)
      clearStartTimeout()

      return new CommandHandle<Output>(
        pid,
        cleanup,
        () => this.kill(pid),
        events,
        opts?.onStdout,
        opts?.onStderr,
        undefined,
        (data, stdinOpts) => this.sendStdin(pid, data, stdinOpts),
        (stdinOpts) => this.closeStdin(pid, stdinOpts),
        this.checkHealth,
        opts?.retainOutput ?? true
      )
    } catch (err) {
      cleanup()
      throw await handleRpcErrorWithHealthCheck(err, this.checkHealth)
    }
  }
}
