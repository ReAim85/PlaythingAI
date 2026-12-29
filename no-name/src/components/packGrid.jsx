// The credit packs from GET /api/billing/packs, shown on /pricing and /app/billing.
import { Badge, Box, Grid, Text, VStack } from '@chakra-ui/react';
import { rupees } from '../lib/format';
import { C, SERIF } from '../lib/theme';

// action(pack) renders the card's button (Buy, Sign up...), or nothing.
export default function PackGrid({ packs, action }) {
  return (
    <Grid templateColumns={{ base: '1fr', md: `repeat(${Math.min(packs.length, 3)}, 1fr)` }} gap={4}>
      {packs.map((pack) => (
        <Box key={pack.id} position="relative" bg={C.bg} border={pack.popular ? '2px solid' : '1px solid'}
          borderColor={pack.popular ? C.navy : C.border} borderRadius="xl" p={6}
          boxShadow={pack.popular ? '0 12px 32px rgba(15,22,35,0.10)' : 'none'}
          data-testid={`pack-${pack.id}`}>
          {pack.popular && (
            <Badge position="absolute" top="-11px" left="24px" bg={C.navy} color="white" px={3} py={1}
              borderRadius="full" fontSize="10px" letterSpacing="0.08em">
              Most popular
            </Badge>
          )}
          <VStack align="flex-start" spacing={1} mb={5}>
            <Text fontSize="sm" fontWeight="600" color={C.heading}>
              {pack.name || `${pack.credits} ${pack.credits === 1 ? 'interview' : 'interviews'}`}
            </Text>
            <Text fontSize="40px" fontFamily={SERIF} lineHeight="1.1" color={C.heading}>{rupees(pack.amountPaise)}</Text>
            <Text fontSize="sm" color={C.muted}>{rupees(pack.perInterviewPaise)}/interview</Text>
          </VStack>
          {action && action(pack)}
        </Box>
      ))}
    </Grid>
  );
}
