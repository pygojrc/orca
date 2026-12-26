// Preload into both Node processes. Reject DNS and non-fixture TCP connections.
const net = require('node:net')
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0]
  if (options.host !== '127.0.0.1' || String(options.port) !== process.env.ORCA_TEST_PORT) {
    throw new Error('Only the loopback model is available in this test')
  }
  return connect.apply(this, args)
}
