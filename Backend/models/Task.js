const mongoose = require("mongoose");

const TaskSchema = new mongoose.Schema({
  title: { type: String, required: true },
  description: { type: String },
  status: { 
    type: String, 
    enum: ["Pending", "In Progress", "Completed"], 
    default: "Pending" 
  },
  deadline: { type: Date },
  completed: { type: Boolean, default: false },
  whatsappReminderDates: { type: [String], default: [] },
  googleEventGeneration: { type: Number, default: 0 },
  googleEventId: { type: String },
  whatsappReminderSentAt: { type: Date },
  whatsappReminderClaimedAt: { type: Date },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
}, { timestamps: true });

module.exports = mongoose.model("Task", TaskSchema);
