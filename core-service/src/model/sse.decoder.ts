export class ServerSentEventDecoder {
  private buffer = "";

  push(chunk: string): string[] {
    this.buffer += chunk;
    const events: string[] = [];
    while (true) {
      const separator = /\r\n\r\n|\n\n|\r\r/.exec(this.buffer);
      if (!separator || separator.index === undefined) break;
      const frame = this.buffer.slice(0, separator.index);
      this.buffer = this.buffer.slice(separator.index + separator[0].length);
      const data = this.extractData(frame);
      if (data !== null) events.push(data);
    }
    return events;
  }

  finish(): string[] {
    if (this.buffer.length === 0) return [];
    const frame = this.buffer;
    this.buffer = "";
    const data = this.extractData(frame);
    return data === null ? [] : [data];
  }

  private extractData(frame: string): string | null {
    const dataLines: string[] = [];
    for (const line of frame.split(/\r\n|\n|\r/)) {
      if (line.length === 0 || line.startsWith(":")) continue;
      if (!line.startsWith("data:")) continue;
      const value = line.slice(5);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
    return dataLines.length === 0 ? null : dataLines.join("\n");
  }
}
