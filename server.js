const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json()); // To parse JSON bodies

const server = http.createServer(app);

// Configure Socket.IO
const io = new Server(server, {
  cors: {
    origin: '*', // Allow all origins for the PHP app
    methods: ['GET', 'POST']
  }
});

// Store connected users (socket.id -> user_id)
// Also store user online status
const userSockets = new Map();
const onlineUsers = new Set();

io.on('connection', (socket) => {
  console.log(`User connected: ${socket.id}`);

  // When a client authenticates via Socket.io
  socket.on('register', (userId) => {
    if (userId) {
      userSockets.set(socket.id, userId.toString());
      onlineUsers.add(userId.toString());
      socket.join(`user_${userId}`); // Join a specific room for direct messaging
      
      // Broadcast online status to everyone
      io.emit('user_status_change', { user_id: userId, status: 'online' });
      
      console.log(`Socket ${socket.id} registered to user ${userId}`);
    }
  });

  // Client-to-client fallbacks for instant live updates
  socket.on('forum_update', (data) => {
    socket.broadcast.emit('new_forum_update', data);
  });

  // Typing indicators
  socket.on('typing', (data) => {
    if (data.receiver_id) {
      io.to(`user_${data.receiver_id}`).emit('user_typing', { sender_id: data.sender_id });
    }
  });

  socket.on('stop_typing', (data) => {
    if (data.receiver_id) {
      io.to(`user_${data.receiver_id}`).emit('user_stopped_typing', { sender_id: data.sender_id });
    }
  });

  // Read receipts
  socket.on('mark_read', (data) => {
    if (data.sender_id && data.receiver_id) {
      io.to(`user_${data.sender_id}`).emit('message_read_receipt', { reader_id: data.receiver_id, message_id: data.message_id });
    }
  });

  socket.on('private_message', (data) => {
    if (data.receiver_id) {
      io.to(`user_${data.receiver_id}`).emit('new_private_message', data);
    }
  });

  socket.on('disconnect', () => {
    const userId = userSockets.get(socket.id);
    if (userId) {
      // Check if user has other active sockets before marking offline
      let hasOtherSockets = false;
      for (let [sid, uid] of userSockets.entries()) {
        if (sid !== socket.id && uid === userId) {
          hasOtherSockets = true;
          break;
        }
      }
      
      if (!hasOtherSockets) {
        onlineUsers.delete(userId);
        io.emit('user_status_change', { user_id: userId, status: 'offline' });
      }
    }
    userSockets.delete(socket.id);
    console.log(`User disconnected: ${socket.id}`);
  });
});

// API endpoint for PHP to emit events
app.post('/emit/notification', (req, res) => {
  const { user_id, title, message } = req.body;
  if (user_id) {
    io.to(`user_${user_id}`).emit('new_notification', { title, message, time: new Date().toISOString() });
    res.status(200).json({ success: true, message: 'Notification emitted' });
  } else {
    io.emit('new_notification', { title, message, time: new Date().toISOString() });
    res.status(200).json({ success: true, message: 'Broadcast emitted' });
  }
});

app.post('/emit/message', (req, res) => {
  const { sender_id, receiver_id, message, type, attachment_path, attachment_name } = req.body;
  if (receiver_id) {
    io.to(`user_${receiver_id}`).emit('new_message', {
      sender_id, receiver_id, message, type, attachment_path, attachment_name, time: new Date().toISOString()
    });
    res.status(200).json({ success: true, message: 'Direct message emitted' });
  } else {
    res.status(400).json({ success: false, message: 'receiver_id is required' });
  }
});

app.post('/emit/forum', (req, res) => {
  const { thread_id, type } = req.body;
  io.emit('new_forum_update', { thread_id, type, time: new Date().toISOString() });
  res.status(200).json({ success: true, message: 'Forum update emitted globally' });
});

// Get online users API for initial load
app.get('/api/online_users', (req, res) => {
  res.status(200).json({ online_users: Array.from(onlineUsers) });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`WebSocket server running on port ${PORT}`);
});
