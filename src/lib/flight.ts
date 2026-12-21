/** The receiver gets the question and both choices only from the audio. */
export const questionCard = (id: string) => {
  if (!/^\d{4}$/.test(id)) throw new Error("Expected four digits");
  return 'root=Deck("Launch or hold?","Flight ' + id +
    '",[ChirpBtn("Launch","V' + id + 'L"),ChirpBtn("Hold","V' + id + 'H","secondary")])';
};

/** Accept only a choice for the active flight. IDs correlate packets, not identities. */
export function flightReply(id: string, received: string) {
  if (!/^\d{4}$/.test(id)) return null;
  const launch = received === "V" + id + "L";
  if (!launch && received !== "V" + id + "H") return null;
  const choice = launch ? "Launch" : "Hold";
  const response = 'root=Deck("Flight ' + id + '","Reply received",[Metric("Decision","' + choice + '")])';
  return { choice, response };
}

export const isFlightPacket = (action: string) => /^V\d{4}[LH]$/.test(action);

export function isFlightCard(program: string) {
  return program.startsWith('root=Deck("Launch or hold?",') || /^root=Deck\("Flight \d{4}","Reply received"/.test(program);
}
