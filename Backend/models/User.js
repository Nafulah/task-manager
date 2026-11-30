const mongoose = require('mongoose')

// User Schema for Registration
const UserSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  googleOAuthState: { type: String },
  googleCalendar: {
    accessToken: { type: String },
    refreshToken: { type: String },
    expiresAt: { type: Date },
    connectedAt: { type: Date }
  },
  whatsapp: {
    phone: { type: String },
    optedInAt: { type: Date }
  }
})

module.exports = mongoose.model('User', UserSchema)
