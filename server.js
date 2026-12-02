const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const { Chess } = require("chess.js");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
app.use(express.static("public"));

const rooms = new Map();
const makeCode = () => crypto.randomBytes(3).toString("hex").toUpperCase();

function publicState(room) {
  return {
    code: room.code,
    fen: room.game.fen(),
    pgn: room.game.pgn(),
    turn: room.game.turn(),
    players: { w: !!room.players.w, b: !!room.players.b },
    result: room.result,
    surrenderFx: room.surrenderFx
  };
}
function broadcast(room) {
  io.to(room.code).emit("state", publicState(room));
}
io.on("connection", socket => {
  socket.on("createRoom", (_, cb) => {
    let code;
    do { code = makeCode(); } while (rooms.has(code));
    const room = { code, game: new Chess(), players: { w: socket.id, b: null }, result: null, surrenderFx: null };
    rooms.set(code, room);
    socket.join(code); socket.data.room = code; socket.data.color = "w";
    cb?.({ ok: true, color: "w", state: publicState(room) });
    broadcast(room);
  });

  socket.on("joinRoom", ({ code }, cb) => {
    code = String(code || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return cb?.({ ok: false, error: "Комната не найдена." });
    if (room.result) return cb?.({ ok: false, error: "Эта партия уже завершена." });
    const color = !room.players.w ? "w" : !room.players.b ? "b" : null;
    if (!color) return cb?.({ ok: false, error: "В комнате уже два игрока." });
    room.players[color] = socket.id;
    socket.join(code); socket.data.room = code; socket.data.color = color;
    cb?.({ ok: true, color, state: publicState(room) });
    broadcast(room);
  });

  socket.on("move", ({ from, to, promotion }, cb) => {
    const room = rooms.get(socket.data.room);
    if (!room || room.result) return cb?.({ ok: false, error: "Партия завершена." });
    const color = socket.data.color;
    if (room.players[color] !== socket.id || room.game.turn() !== color)
      return cb?.({ ok: false, error: "Сейчас не ваш ход." });
    try {
      const move = room.game.move({ from, to, promotion: promotion || "q" });
      if (!move) return cb?.({ ok: false, error: "Недопустимый ход." });
      if (room.game.isCheckmate()) room.result = { winner: color, reason: "checkmate" };
      else if (room.game.isDraw()) room.result = { winner: null, reason: "draw" };
      cb?.({ ok: true });
      broadcast(room);
    } catch {
      cb?.({ ok: false, error: "Недопустимый ход." });
    }
  });

  socket.on("surrenderFlip", (_, cb) => {
    const room = rooms.get(socket.data.room);
    const color = socket.data.color;
    if (!room || room.result || room.players[color] !== socket.id)
      return cb?.({ ok: false, error: "Нельзя завершить эту партию." });
    room.result = { winner: color === "w" ? "b" : "w", loser: color, reason: "surrender" };
    room.surrenderFx = { id: crypto.randomUUID(), by: color, at: Date.now() };
    broadcast(room);
    cb?.({ ok: true });
  });

  socket.on("disconnect", () => {
    const code = socket.data.room, color = socket.data.color, room = rooms.get(code);
    if (!room || !color || room.players[color] !== socket.id) return;
    // Keep the seat reserved so a brief network interruption does not silently award a win.
    io.to(code).emit("notice", "Игрок отключился. Его место сохранено до перезагрузки комнаты.");
  });
});

server.listen(PORT, () => console.log(`Chess Flip Online listening on ${PORT}`));