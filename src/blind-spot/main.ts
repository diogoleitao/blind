// Blind Spot: the background process that holds the Shells, so they keep running after the app quits. The app starts it
// from its own executable run as Node, detached, passing the socket to listen on and the file to keep what it keeps for
// the next app in.
//
// Its log is set up before the rest of Blind Spot is loaded, so that what loading writes is timestamped too, and an
// error loading it, e.g. node-pty's, ends Blind Spot with its line. Imported statically, the rest would load first, its
// dependencies imported at the top of the built file.
import { build } from '../shared/build'
import { createLog, type Signal, signals } from './log'
import { protocolVersion } from './protocol'

const log = createLog({ console, now: () => new Date(), exit: (code) => process.exit(code) })
log.started({ pid: process.pid, build, protocolVersion })
// A signal ends Blind Spot once the app is told why, so the app doesn't take it for a failure. Until Blind Spot serves
// the app, there is none to tell.
let tellApp = (_signal: Signal) => Promise.resolve()
for (const signal of signals) process.on(signal, () => tellApp(signal).then(() => log.ended(signal)))
// No error is caught short of these: an unknown one still ends Blind Spot, which the app recovers from. A rejection
// Node reports as uncaught, e.g. a top-level await's, says so in its origin.
process.on('uncaughtException', (error, origin) =>
  log.ended(origin === 'unhandledRejection' ? 'unhandled rejection' : 'uncaught exception', error)
)
process.on('unhandledRejection', (reason) => log.ended('unhandled rejection', reason))

const [socketPath, keptFile] = process.argv.slice(2)
const { runBlindSpot } = await import('./run')
const blindSpot = await runBlindSpot({ log, socketPath, keptFile })
tellApp = (signal) => blindSpot.endingOn(signal)
