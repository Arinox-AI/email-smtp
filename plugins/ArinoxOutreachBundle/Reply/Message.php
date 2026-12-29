<?php

declare(strict_types=1);

namespace MauticPlugin\ArinoxOutreachBundle\Reply;

final class Message
{
    /**
     * @param string                $from    bare address, any case
     * @param array<string, string> $headers lower-case header names
     * @param string                $body    plain text
     */
    public function __construct(
        public readonly string $id,
        public readonly string $from,
        public readonly string $subject,
        public readonly array $headers,
        public readonly string $body,
    ) {
    }
}
