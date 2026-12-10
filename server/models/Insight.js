import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Last AI analysis of each period of the Análisis page (one document per range). It is reused
 * for a few hours so reopening the page does not spend the free Gemini quota; «Regenerar»
 * replaces it. Holds only the AI's text about aggregated numbers, never client data.
 */
const insightSchema = new Schema(
  {
    range: { type: String, required: true, unique: true },
    // Last day of the analysed period: a saved analysis of an older period is not reused.
    periodFrom: { type: String, required: true },
    periodTo: { type: String, required: true },
    model: { type: String, required: true },
    analysis: { type: Schema.Types.Mixed, required: true },
    generatedAt: { type: Date, required: true },
    // Until this instant the analysis is reused instead of asking the AI again.
    expiresAt: { type: Date, required: true },
    // Real time of the last save: MongoDB deletes documents untouched for 2 days (TTL index).
    savedAt: { type: Date, required: true },
  },
  { timestamps: false, minimize: false },
);

insightSchema.index({ savedAt: 1 }, { expireAfterSeconds: 2 * 24 * 60 * 60, name: 'ttl_2_days' });

export const Insight = mongoose.models.Insight || mongoose.model('Insight', insightSchema);
