import { parentPort, workerData } from 'node:worker_threads'
import { discover, type DiscoveryInput } from './discover.ts'

// Each build gets a fresh module graph, including imports of author configuration.
parentPort?.postMessage(await discover(workerData as DiscoveryInput))
