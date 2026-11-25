import mongoose from "mongoose";

const invoiceCounterSchema = new mongoose.Schema(
  {
    date: {
      type: String, // YYYYMMDD
      required: true,
      unique: true,
      index: true,
    },
    seq: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

export default mongoose.models.invoicecounter ||
  mongoose.model("invoicecounter", invoiceCounterSchema);
